package com.bookrush.catalog.asset;

import com.bookrush.catalog.persistence.model.*;
import com.bookrush.catalog.storage.*;
import jakarta.persistence.*;
import java.io.*;
import java.net.URI;
import java.time.*;
import java.util.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
@ConditionalOnProperty(name = "storage.enabled", havingValue = "true")
public class AssetService {
  private static final Logger log = LoggerFactory.getLogger(AssetService.class);
  private final EntityManager em;
  private final TransactionTemplate tx;
  private final ObjectStorage storage;
  private final StorageProperties props;
  private final BucketSelector buckets;
  private final JdbcTemplate jdbc;

  public AssetService(
      EntityManager em,
      PlatformTransactionManager manager,
      ObjectStorage storage,
      StorageProperties props,
      BucketSelector buckets) {
    this(em, manager, storage, props, buckets, null);
  }

  @Autowired
  public AssetService(
      EntityManager em,
      PlatformTransactionManager manager,
      ObjectStorage storage,
      StorageProperties props,
      BucketSelector buckets,
      JdbcTemplate jdbc) {
    this.em = em;
    this.tx = new TransactionTemplate(manager);
    this.storage = storage;
    this.props = props;
    this.buckets = buckets;
    this.jdbc = jdbc;
  }

  /** Asset metadata only: no signed capability or permanent URL is persisted. */
  public record AssetView(
      UUID id,
      UUID bookId,
      UUID editionId,
      BookAssetAssetType type,
      BookAssetAssetRole role,
      BookAssetStatus status) {}

  public record VersionView(
      UUID id,
      int number,
      BookAssetVersionStatus status,
      String bucket,
      String objectKey,
      String contentType,
      Long sizeBytes,
      String sha256) {}

  public record UploadResult(AssetView asset, VersionView version) {}

  public record DownloadLink(URI url, Instant expiresAt) {}

  private record Reservation(UUID assetId, UUID versionId, ObjectStorage.Location location) {}

  private static ResponseStatusException missing() {
    return new ResponseStatusException(HttpStatus.NOT_FOUND, "Asset or book not found");
  }

  private static String intentKey(UUID versionId) {
    return "asset-object:" + versionId;
  }

  private BookAsset asset(UUID book, UUID id) {
    BookAsset a = em.find(BookAsset.class, id);
    if (a == null || !a.getBookId().equals(book)) throw missing();
    return a;
  }

  private AssetView view(BookAsset a) {
    return new AssetView(
        a.getId(),
        a.getBookId(),
        a.getEditionId(),
        a.getAssetType(),
        a.getAssetRole(),
        a.getStatus());
  }

  private VersionView view(BookAssetVersion v) {
    return new VersionView(
        v.getId(),
        v.getVersionNumber(),
        v.getStatus(),
        v.getBucket(),
        v.getObjectKey(),
        v.getContentType(),
        v.getSizeBytes(),
        v.getSha256());
  }

  private ObjectStorage.Location location(BookAssetVersion v) {
    return new ObjectStorage.Location(v.getBucket(), v.getObjectKey());
  }

  public UploadResult upload(
      UUID book,
      UUID existing,
      UUID edition,
      UUID source,
      UUID license,
      BookAssetAssetType type,
      BookAssetAssetRole role,
      String filename,
      String declared,
      InputStream input)
      throws IOException {
    try (UploadFile file =
        UploadFile.read(input, filename, declared, type, props.maxUploadBytes())) {
      if (existing != null && role == BookAssetAssetRole.SOURCE) {
        throw new IllegalArgumentException("SOURCE assets are immutable");
      }
      UploadResult duplicate = null;
      if (jdbc != null && existing == null) {
        duplicate =
            tx.execute(
                status ->
                    em.createQuery(
                            "select v from BookAssetVersion v where v.sha256=:hash and v.status in"
                                + " :statuses and v.bookAssetId in (select a.id from BookAsset a"
                                + " where a.bookId=:book and a.assetRole=:role and"
                                + " a.assetType=:type)",
                            BookAssetVersion.class)
                        .setParameter("hash", file.sha256())
                        .setParameter(
                            "statuses",
                            List.of(
                                BookAssetVersionStatus.AVAILABLE,
                                BookAssetVersionStatus.PENDING_UPLOAD))
                        .setParameter("book", book)
                        .setParameter("role", role)
                        .setParameter("type", type)
                        .setMaxResults(1)
                        .getResultStream()
                        .map(
                            v ->
                                new UploadResult(
                                    view(em.find(BookAsset.class, v.getBookAssetId())), view(v)))
                        .findFirst()
                        .orElse(null));
      }
      if (duplicate != null) return duplicate;
      Reservation r =
          tx.execute(
              status -> {
                if (em.find(Book.class, book) == null) throw missing();
                BookAsset a;
                if (existing == null) {
                  if (source == null || em.find(Source.class, source) == null)
                    throw new IllegalArgumentException("Unknown source");
                  if (license != null && em.find(License.class, license) == null)
                    throw new IllegalArgumentException("Unknown license");
                  if (edition != null) {
                    Edition e = em.find(Edition.class, edition);
                    if (e == null || !e.getBookId().equals(book))
                      throw new IllegalArgumentException("Edition does not belong to work");
                  }
                  a = new BookAsset();
                  a.setBookId(book);
                  a.setEditionId(edition);
                  a.setSourceId(source);
                  a.setLicenseId(license);
                  a.setAssetType(type);
                  a.setAssetRole(role);
                  a.setStatus(BookAssetStatus.INACTIVE);
                  em.persist(a);
                  em.flush();
                } else {
                  a = asset(book, existing);
                  em.lock(a, LockModeType.PESSIMISTIC_WRITE);
                  if (a.getStatus() == BookAssetStatus.DELETED)
                    throw new IllegalArgumentException("Asset is deleted");
                  if (a.getAssetType() != type)
                    throw new IllegalArgumentException("Version type differs");
                  a.setStatus(
                      BookAssetStatus
                          .INACTIVE); // Every new version requires explicit approval again.
                }
                int number =
                    em.createQuery(
                                "select coalesce(max(v.versionNumber),0) from BookAssetVersion v"
                                    + " where v.bookAssetId=:id",
                                Integer.class)
                            .setParameter("id", a.getId())
                            .getSingleResult()
                        + 1;
                BookAssetVersion v = new BookAssetVersion();
                v.setBookAssetId(a.getId());
                v.setVersionNumber(number);
                v.setStorageProvider(StorageProvider.S3);
                v.setBucket(buckets.select(a.getAssetRole()));
                v.setObjectKey(
                    ObjectKeyBuilder.build(
                        book, a.getId(), a.getAssetRole(), number, file.filename()));
                v.setOriginalFilename(file.filename());
                v.setContentType(file.contentType());
                v.setSizeBytes(file.size());
                v.setSha256(file.sha256());
                v.setStatus(BookAssetVersionStatus.PENDING_UPLOAD);
                em.persist(v);
                em.flush();
                if (jdbc != null) {
                  jdbc.update(
                      """
INSERT INTO catalog.storage_intent
  (id, operation_key, asset_id, asset_version_id, storage_provider, bucket, object_key, expected_sha256, state, next_attempt_at)
VALUES (?, ?, ?, ?, 'S3', ?, ?, ?, 'PLANNED', clock_timestamp())
ON CONFLICT (operation_key) DO UPDATE SET state='PLANNED', last_error=NULL, next_attempt_at=clock_timestamp(), updated_at=clock_timestamp()
""",
                      UUID.randomUUID(),
                      intentKey(v.getId()),
                      a.getId(),
                      v.getId(),
                      v.getBucket(),
                      v.getObjectKey(),
                      v.getSha256());
                }
                return new Reservation(a.getId(), v.getId(), location(v));
              });
      boolean collision = false;
      try {
        if (jdbc != null)
          jdbc.update(
              "UPDATE catalog.storage_intent SET state='UPLOADING', attempt_count=attempt_count+1,"
                  + " updated_at=clock_timestamp() WHERE operation_key=?",
              intentKey(r.versionId()));
        storage.upload(r.location(), file.path(), file.contentType(), file.sha256());
        var metadata =
            storage
                .head(r.location())
                .orElseThrow(() -> new StorageFailure(StorageFailure.Kind.NOT_FOUND));
        if (metadata.size() != file.size()
            || !file.sha256().equals(metadata.sha256())
            || !file.contentType().equals(metadata.contentType()))
          throw new StorageFailure(StorageFailure.Kind.UNAVAILABLE);
        UploadResult result =
            tx.execute(
                status -> {
                  var current = asset(book, r.assetId());
                  em.lock(current, LockModeType.PESSIMISTIC_WRITE);
                  if (current.getStatus() == BookAssetStatus.DELETED)
                    throw new IllegalArgumentException("Asset deleted during upload");
                  if (jdbc != null) {
                    em.createNativeQuery(
                            "UPDATE catalog.book_asset_version SET verified_at=clock_timestamp(),"
                                + " verification_method='HEAD_SHA256',"
                                + " availability_status='AVAILABLE', current_eligible=true WHERE"
                                + " id=:version")
                        .setParameter("version", r.versionId())
                        .executeUpdate();
                  }
                  var v = em.find(BookAssetVersion.class, r.versionId());
                  v.setStatus(BookAssetVersionStatus.AVAILABLE);
                  em.flush();
                  if (jdbc != null) {
                    em.createNativeQuery(
                            "UPDATE catalog.book_asset SET current_version_id=:version WHERE"
                                + " id=:asset")
                        .setParameter("version", r.versionId())
                        .setParameter("asset", r.assetId())
                        .executeUpdate();
                    jdbc.update(
                        "UPDATE catalog.storage_intent SET state='COMMITTED', next_attempt_at=NULL,"
                            + " last_error=NULL, updated_at=clock_timestamp() WHERE"
                            + " operation_key=?",
                        intentKey(r.versionId()));
                  }
                  return new UploadResult(view(asset(book, r.assetId())), view(v));
                });
        log.info(
            "asset upload result=ok");
        return result;
      } catch (RuntimeException failure) {
        log.warn(
            "asset upload failed kind={} message={}",
            failure.getClass().getSimpleName(),
            failure.getMessage());
        collision = failure instanceof StorageFailure s && s.kind() == StorageFailure.Kind.CONFLICT;
        // Keep the object for storage_intent/reconciliation. A failed database
        // confirmation must not eagerly delete a possibly verified immutable object.
        try {
          tx.executeWithoutResult(
              status -> {
                em.find(BookAssetVersion.class, r.versionId())
                    .setStatus(BookAssetVersionStatus.FAILED);
              });
        } catch (RuntimeException ignored) {
          log.error(
              "asset recovery required");
        }
        if (jdbc != null)
          jdbc.update(
              "UPDATE catalog.storage_intent SET state='FAILED', last_error=?,"
                  + " next_attempt_at=clock_timestamp(), updated_at=clock_timestamp() WHERE"
                  + " operation_key=?",
              String.valueOf(failure.getMessage()),
              intentKey(r.versionId()));
        // A committed pending/failed row retains the exact key even if DB or compensation is
        // unavailable.
        throw failure;
      }
    }
  }

  public List<AssetView> list(UUID book, int page) {
    return tx.execute(
        s -> {
          if (em.find(Book.class, book) == null) throw missing();
          return em
              .createQuery(
                  "select a from BookAsset a where a.bookId=:book order by a.id", BookAsset.class)
              .setParameter("book", book)
              .setFirstResult(Math.multiplyExact(Math.max(0, page), 50))
              .setMaxResults(50)
              .getResultList()
              .stream()
              .map(this::view)
              .toList();
        });
  }

  public AssetView get(UUID book, UUID id) {
    return tx.execute(s -> view(asset(book, id)));
  }

  public List<VersionView> versions(UUID book, UUID id, int page) {
    return tx.execute(
        s -> {
          asset(book, id);
          return em
              .createQuery(
                  "select v from BookAssetVersion v where v.bookAssetId=:id order by"
                      + " v.versionNumber desc",
                  BookAssetVersion.class)
              .setParameter("id", id)
              .setFirstResult(Math.multiplyExact(Math.max(0, page), 50))
              .setMaxResults(50)
              .getResultList()
              .stream()
              .map(this::view)
              .toList();
        });
  }

  public void approve(UUID book, UUID id) {
    tx.executeWithoutResult(
        s -> {
          BookAsset a = asset(book, id);
          em.lock(a, LockModeType.PESSIMISTIC_WRITE);
          if (a.getStatus() == BookAssetStatus.DELETED
              || (a.getAssetRole() != BookAssetAssetRole.PUBLIC
                  && a.getAssetRole() != BookAssetAssetRole.COVER)
              || !distributionAllowed(a))
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "Public distribution requires explicit redistribution permission");
          long pending =
              em.createQuery(
                      "select count(v) from BookAssetVersion v where v.bookAssetId=:id and"
                          + " v.status=:status",
                      Long.class)
                  .setParameter("id", id)
                  .setParameter("status", BookAssetVersionStatus.PENDING_UPLOAD)
                  .getSingleResult();
          if (pending > 0)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Upload still pending");
          latest(a.getId());
          a.setStatus(BookAssetStatus.ACTIVE);
        });
  }

  private boolean licensed(BookAsset a) {
    UUID id = a.getLicenseId();
    if (id == null && a.getEditionId() != null)
      id = em.find(Edition.class, a.getEditionId()).getLicenseId();
    return id != null && Boolean.TRUE.equals(em.find(License.class, id).getRedistributionAllowed());
  }

  private boolean distributionAllowed(BookAsset a) {
    if (jdbc == null) return licensed(a);
    Integer approved =
        jdbc.queryForObject(
            """
            SELECT count(*) FROM catalog.rights_decision
            WHERE action='DISTRIBUTION' AND distribution_status='APPROVED' AND territory='GLOBAL'
              AND (asset_id=? OR edition_id=?)
              AND (valid_from IS NULL OR valid_from <= clock_timestamp())
              AND (valid_until IS NULL OR valid_until > clock_timestamp())
            """,
            Integer.class,
            a.getId(),
            a.getEditionId());
    return (approved != null && approved > 0) || licensed(a);
  }

  private BookAssetVersion latest(UUID asset) {
    return em.createQuery(
            "select v from BookAssetVersion v where v.bookAssetId=:id and v.status=:status order by"
                + " v.versionNumber desc",
            BookAssetVersion.class)
        .setParameter("id", asset)
        .setParameter("status", BookAssetVersionStatus.AVAILABLE)
        .setMaxResults(1)
        .getResultStream()
        .findFirst()
        .orElseThrow(AssetService::missing);
  }

  public DownloadLink link(UUID book, UUID id, boolean publicRequest) {
    return link(book, id, publicRequest, true);
  }

  /**
   * Creates a public signed link for a thumbnail. Thumbnails are safe to display for books still
   * awaiting editorial activation, but the asset and its redistribution decision must still be
   * approved.
   */
  public DownloadLink thumbnailLink(UUID book, UUID id) {
    return link(book, id, true, false);
  }

  private DownloadLink link(UUID book, UUID id, boolean publicRequest, boolean requireActiveBook) {
    return tx.execute(
        s -> {
          BookAsset a = asset(book, id);
          if (a.getStatus() == BookAssetStatus.DELETED) throw missing();
          if (publicRequest
              && (a.getStatus() != BookAssetStatus.ACTIVE
                  || (a.getAssetRole() != BookAssetAssetRole.PUBLIC
                      && a.getAssetRole() != BookAssetAssetRole.COVER)
                  || (requireActiveBook && em.find(Book.class, book).getStatus() != BookStatus.ACTIVE)
                  || !distributionAllowed(a))) throw missing();
          var v = latest(id);
          if (storage.head(location(v)).isEmpty())
            throw new ResponseStatusException(
                HttpStatus.CONFLICT, "Object missing; reconciliation required");
          Duration ttl = Duration.ofSeconds(props.urlTtlSeconds());
          return new DownloadLink(
              storage.downloadUrl(location(v), v.getOriginalFilename(), ttl),
              Instant.now().plus(ttl));
        });
  }

  public List<AssetView> approvedReaderAssets(UUID book) {
    return tx.execute(status -> {
      var title = em.find(Book.class, book);
      if (title == null || title.getStatus() != BookStatus.ACTIVE) throw missing();
      return em.createQuery("""
          select a from BookAsset a where a.bookId=:book and a.status=:active
          """, BookAsset.class).setParameter("book", book)
          .setParameter("active", BookAssetStatus.ACTIVE)
          .getResultStream()
          .filter(a -> a.getAssetRole() == BookAssetAssetRole.PUBLIC || a.getAssetRole() == BookAssetAssetRole.COVER)
          .filter(this::distributionAllowed).map(this::view).toList();
    });
  }

  public ReaderDownload operatorDownload(UUID book, UUID id) {
    return tx.execute(status -> {
      if (asset(book, id).getStatus() == BookAssetStatus.DELETED) throw missing();
      return describe(latest(id));
    });
  }

  public DownloadLink authenticatedOperatorLink(UUID book, UUID id) {
    operatorDownload(book, id);
    return new DownloadLink(URI.create("/api/admin/books/" + book + "/assets/" + id + "/content"), null);
  }

  public DownloadLink authenticatedLink(UUID book, UUID id) {
    tx.executeWithoutResult(status -> approvedDownload(book, id, false));
    return new DownloadLink(URI.create("/api/v1/books/" + book + "/reader-assets/" + id + "/content"), null);
  }

  public DownloadLink authenticatedTextLink(UUID book, UUID versionId) {
    tx.executeWithoutResult(status -> currentReaderText(book, versionId));
    return new DownloadLink(URI.create("/api/v1/books/" + book + "/reader-assets/text-versions/" + versionId + "/content"),
        null);
  }

  public record ReaderDownload(ObjectStorage.Location location, String contentType, Long size) {}

  public ReaderDownload readerDownload(UUID book, UUID id, boolean thumbnail) {
    return tx.execute(status -> describe(approvedDownload(book, id, thumbnail)));
  }

  public ReaderDownload readerText(UUID book, UUID versionId) {
    return tx.execute(status -> describe(currentReaderText(book, versionId)));
  }

  public InputStream readerBytes(ReaderDownload download) {
    return storage.download(download.location());
  }

  private ReaderDownload describe(BookAssetVersion version) {
    return new ReaderDownload(location(version), version.getContentType(), version.getSizeBytes());
  }

  private BookAssetVersion approvedDownload(UUID book, UUID id, boolean thumbnail) {
    var selected = asset(book, id);
    if (selected.getStatus() != BookAssetStatus.ACTIVE
        || (selected.getAssetRole() != BookAssetAssetRole.PUBLIC && selected.getAssetRole() != BookAssetAssetRole.COVER)
        || (thumbnail && selected.getAssetType() != BookAssetAssetType.THUMBNAIL)
        || (!thumbnail && em.find(Book.class, book).getStatus() != BookStatus.ACTIVE)
        || !distributionAllowed(selected)) throw missing();
    return latest(id);
  }

  private BookAssetVersion currentReaderText(UUID book, UUID versionId) {
    var title = em.find(Book.class, book);
    if (title == null || title.getStatus() != BookStatus.ACTIVE) throw missing();
    var versions = jdbc.queryForList("""
        SELECT v.id FROM catalog.book_asset_version v
        JOIN catalog.book_asset a ON a.id=v.book_asset_id
        WHERE a.book_id=? AND a.asset_type='TXT' AND a.status<>'DELETED' AND v.status='AVAILABLE'
        ORDER BY v.created_at DESC, v.id DESC LIMIT 1
        """, UUID.class, book);
    if (versions.isEmpty() || !versions.getFirst().equals(versionId)) throw missing();
    var version = em.find(BookAssetVersion.class, versionId);
    if (!distributionAllowed(asset(book, version.getBookAssetId()))) throw missing();
    return version;
  }

  /** Signs the exact version requested by a reader projection; never substitutes the latest version. */
  public DownloadLink linkVersion(UUID book, UUID versionId) {
    return tx.execute(s -> {
      BookAssetVersion version = em.find(BookAssetVersion.class, versionId);
      if (version == null) throw missing();
      BookAsset asset = asset(book, version.getBookAssetId());
      if (asset.getStatus() == BookAssetStatus.DELETED
          || version.getStatus() != BookAssetVersionStatus.AVAILABLE) throw missing();
      var location = location(version);
      if (storage.head(location).isEmpty())
        throw new ResponseStatusException(HttpStatus.CONFLICT, "Object missing; reconciliation required");
      Duration ttl = Duration.ofSeconds(props.urlTtlSeconds());
      return new DownloadLink(storage.downloadUrl(location, version.getOriginalFilename(), ttl), Instant.now().plus(ttl));
    });
  }

  /** Streams the exact approved text version to an authenticated content-service caller. */
  public InputStream downloadVersion(UUID book, UUID versionId) {
    ObjectStorage.Location location =
        tx.execute(status -> readableLocation(book, em.find(BookAssetVersion.class, versionId)));
    return storage.download(location);
  }

  private ObjectStorage.Location readableLocation(UUID book, BookAssetVersion version) {
    if (version == null) throw missing();
    BookAsset asset = asset(book, version.getBookAssetId());
    if (asset.getStatus() == BookAssetStatus.DELETED
        || version.getStatus() != BookAssetVersionStatus.AVAILABLE) throw missing();
    var candidate = location(version);
    if (storage.head(candidate).isEmpty())
      throw new ResponseStatusException(
          HttpStatus.CONFLICT, "Object missing; reconciliation required");
    return candidate;
  }

  /** Streams the latest available version for an internal reader projection. */
  public InputStream downloadLatest(UUID book, UUID assetId) {
    ObjectStorage.Location location =
        tx.execute(status -> readableLocation(book, latest(assetId)));
    return storage.download(location);
  }

  public String contentType(UUID book, UUID assetId) {
    return latest(assetId).getContentType();
  }

  public void delete(UUID book, UUID id) {
    List<VersionView> versions =
        tx.execute(
            s -> {
              BookAsset a = asset(book, id);
              em.lock(a, LockModeType.PESSIMISTIC_WRITE);
              a.setStatus(BookAssetStatus.DELETED);
              return em
                  .createQuery(
                      "select v from BookAssetVersion v where v.bookAssetId=:id",
                      BookAssetVersion.class)
                  .setParameter("id", id)
                  .getResultList()
                  .stream()
                  .map(this::view)
                  .toList();
            });
    for (var v : versions)
      if (v.status() != BookAssetVersionStatus.DELETED) {
        var key = intentKey(v.id());
        if (jdbc != null)
          jdbc.update(
              """
INSERT INTO catalog.storage_intent
  (id, operation_key, asset_id, asset_version_id, storage_provider, bucket, object_key, state, next_attempt_at)
VALUES (?, ?, ?, ?, 'S3', ?, ?, 'DELETE_CANDIDATE', clock_timestamp())
ON CONFLICT (operation_key) DO UPDATE SET state='DELETE_CANDIDATE', last_error=NULL, next_attempt_at=clock_timestamp(), updated_at=clock_timestamp()
""",
              UUID.randomUUID(),
              key,
              id,
              v.id(),
              v.bucket(),
              v.objectKey());
        try {
          if (jdbc != null)
            jdbc.update(
                "UPDATE catalog.storage_intent SET state='UPLOADING',"
                    + " attempt_count=attempt_count+1, updated_at=clock_timestamp() WHERE"
                    + " operation_key=?",
                key);
          storage.delete(new ObjectStorage.Location(v.bucket(), v.objectKey()));
          tx.executeWithoutResult(
              s ->
                  em.find(BookAssetVersion.class, v.id())
                      .setStatus(BookAssetVersionStatus.DELETED));
          if (jdbc != null)
            jdbc.update(
                "UPDATE catalog.storage_intent SET state='DELETED', next_attempt_at=NULL,"
                    + " last_error=NULL, updated_at=clock_timestamp() WHERE operation_key=?",
                key);
        } catch (RuntimeException failure) {
          if (jdbc != null)
            jdbc.update(
                "UPDATE catalog.storage_intent SET state='RETRY_WAIT', last_error=?,"
                    + " next_attempt_at=clock_timestamp(), updated_at=clock_timestamp() WHERE"
                    + " operation_key=?",
                String.valueOf(failure.getMessage()),
                key);
          throw failure;
        }
      }
  }
}
