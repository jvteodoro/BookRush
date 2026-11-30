package com.bookrush.catalog.asset;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.bookrush.catalog.storage.ObjectStorage;
import jakarta.persistence.EntityManager;
import java.io.ByteArrayInputStream;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest(properties = "storage.enabled=false")
class ReaderAssetPostgresIT {
  @Autowired EntityManager entityManager;
  @Autowired PlatformTransactionManager transactions;
  @Autowired JdbcTemplate jdbc;

  @Test
  void streamsLatestEpubWithoutAnOpenPersistenceContext() throws Exception {
    UUID book = UUID.randomUUID();
    UUID asset = UUID.randomUUID();
    var location = new ObjectStorage.Location("books-public", "reader-test/" + asset);
    byte[] epub = {80, 75, 3, 4};
    var storage = mock(ObjectStorage.class);
    when(storage.head(location)).thenReturn(Optional.of(
        new ObjectStorage.Metadata(epub.length, "application/epub+zip", "a".repeat(64))));
    when(storage.download(location)).thenReturn(new ByteArrayInputStream(epub));
    jdbc.update("INSERT INTO catalog.book(id,canonical_title,status) VALUES (?,'Reader EPUB','ACTIVE')", book);
    try {
      jdbc.update("""
          INSERT INTO catalog.book_asset (id,book_id,source_id,asset_type,asset_role,status)
          SELECT ?,?,id,'EPUB','PUBLIC','ACTIVE' FROM catalog.source WHERE code='ADMIN_UPLOAD'
          """, asset, book);
      jdbc.update("""
          INSERT INTO catalog.book_asset_version
            (id,book_asset_id,version_number,storage_provider,bucket,object_key,content_type,size_bytes,sha256,status)
          VALUES (?,?,1,'S3',?,?,'application/epub+zip',?,?,'AVAILABLE')
          """, UUID.randomUUID(), asset, location.bucket(), location.key(), epub.length, "a".repeat(64));
      var service = new AssetService(entityManager, transactions, storage, null, null);
      try (var stream = service.downloadLatest(book, asset)) {
        assertArrayEquals(epub, stream.readAllBytes());
      }
    } finally {
      jdbc.update("DELETE FROM catalog.book_asset_version WHERE book_asset_id=?", asset);
      jdbc.update("DELETE FROM catalog.book_asset WHERE id=?", asset);
      jdbc.update("DELETE FROM catalog.book WHERE id=?", book);
    }
  }
}
