package com.bookrush.publisherservice.api;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
class PublisherEditorialTest extends PublisherWorkflowFixture {
  void ready(int rights) {
    when(ownership.lockForReview(id)).thenReturn(state("PROCESSING"));
    when(db.queryForObject(contains("rights_attestation"),eq(Integer.class),eq(id),eq(owner.issuer()),eq(owner.subject()))).thenReturn(rights);
    when(db.update(contains("INSERT INTO publisher.published_work"),any(),any(),any(),any(),any(),any())).thenReturn(1);
  }
  @Test void approvalPromotesCatalogBeforeRecordingPublication() {
    ready(1);controller.review(id,new PublisherController.Review("APPROVED",null,null),PublisherTestIdentity.operator("editor"));
    var sequence=inOrder(ingestion,db);
    sequence.verify(ingestion).publication(eq(id),eq(book),any(UUID.class),eq(PublisherTestIdentity.EDITORIAL+"|editor"),eq("PUBLISH"));
    sequence.verify(db).update(contains("INSERT INTO publisher.published_work"),any(UUID.class),eq(id),eq(book),eq("owner"),eq(owner.issuer()),eq("owner"));
  }
  @Test void missingRightsCannotPromoteTheBook() {
    ready(0);assertEquals(409,assertThrows(ResponseStatusException.class,()->controller.review(id,new PublisherController.Review("APPROVED",null,null),PublisherTestIdentity.operator("editor"))).getStatusCode().value());verifyNoInteractions(ingestion);
  }
  @Test void nonOperatorCannotApprove() {
    assertEquals(403,assertThrows(ResponseStatusException.class,()->controller.review(id,new PublisherController.Review("APPROVED",null,null),PublisherTestIdentity.author("owner"))).getStatusCode().value());verifyNoInteractions(ingestion,db);
  }
  @Test void remoteFailureCannotRecordLocalApproval() {
    ready(1);doThrow(new IllegalStateException("fixture failure")).when(ingestion).publication(any(),any(),any(),any(),any());
    assertThrows(IllegalStateException.class,()->controller.review(id,new PublisherController.Review("APPROVED",null,null),PublisherTestIdentity.operator("editor")));
    verify(db,never()).update(contains("INSERT INTO publisher.published_work"),any(),any(),any(),any(),any(),any());
  }
  @Test void otherOwnerCannotAttestRights() {
    when(ownership.lock(id,owner)).thenThrow(PublisherOwnership.missing());
    assertEquals(404,assertThrows(ResponseStatusException.class,()->controller.rights(id,new PublisherController.Rights("DISTRIBUTION","GLOBAL","fixture",true),PublisherTestIdentity.author("owner"))).getStatusCode().value());
  }
}
