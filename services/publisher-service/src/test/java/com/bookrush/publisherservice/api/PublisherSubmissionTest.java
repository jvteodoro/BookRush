package com.bookrush.publisherservice.api;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import java.sql.ResultSet;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
class PublisherSubmissionTest extends PublisherWorkflowFixture {
  void fixture(String state,boolean uploaded) throws Exception {
    when(ownership.lock(id,owner)).thenReturn(state(state));
    when(db.query(contains("FROM publisher.staged_upload"),any(ResultSetExtractor.class),eq(id),eq(owner.issuer()),eq("owner"))).thenAnswer(call->{
      var rs=mock(ResultSet.class);when(rs.next()).thenReturn(uploaded);when(rs.getString(1)).thenReturn("fixture.epub");when(rs.getString(2)).thenReturn("application/epub+zip");when(rs.getString(3)).thenReturn("a".repeat(64));return ((ResultSetExtractor<?>)call.getArgument(1)).extractData(rs);
    });
    when(db.queryForObject(contains("SELECT status"),eq(String.class),eq(id),eq(owner.issuer()),eq("owner"))).thenReturn("PROCESSING");
  }
  @Test void finalizedUploadStartsIngestionAndEntersReviewQueue() throws Exception {
    fixture("UPLOADED",true);assertEquals("PROCESSING",((Map<?,?>)controller.submit(id,PublisherTestIdentity.author("owner"),new MockHttpServletRequest())).get("status"));
    verify(ingestion).process(id,"My book","fixture.epub","books-staging","application/epub+zip","a".repeat(64), null, null);
    verify(db).update(contains("INSERT INTO publisher.publication_review"),any(),eq(id),eq(id));
  }
  @Test void ingestionFailureRestoresUploadedStateSoTheOwnerCanRetry() throws Exception {
    fixture("UPLOADED",true);doThrow(new IllegalStateException("unavailable")).when(ingestion).process(any(),any(),any(),any(),any(),any(), any(), any());
    assertEquals(503,assertThrows(ResponseStatusException.class,()->controller.submit(id,PublisherTestIdentity.author("owner"),new MockHttpServletRequest())).getStatusCode().value());
    verify(db).update(contains("SET status=?"),eq("UPLOADED"),eq(id),eq(owner.issuer()),eq("owner"));
  }
  @Test void draftWithoutFinalizedUploadCannotEnterReview() throws Exception {
    fixture("DRAFT",false);assertEquals(409,assertThrows(ResponseStatusException.class,()->controller.submit(id,PublisherTestIdentity.author("owner"),new MockHttpServletRequest())).getStatusCode().value());verifyNoInteractions(ingestion);
  }
  @Test void repeatedSubmissionDoesNotRepeatIngestion() throws Exception {
    fixture("PROCESSING",true);controller.submit(id,PublisherTestIdentity.author("owner"),new MockHttpServletRequest());verifyNoInteractions(ingestion);
  }
  @Test void foreignDraftIsNotVisible() {
    when(ownership.lock(id,owner)).thenThrow(PublisherOwnership.missing());assertEquals(404,assertThrows(ResponseStatusException.class,()->controller.submit(id,PublisherTestIdentity.author("owner"),new MockHttpServletRequest())).getStatusCode().value());verifyNoInteractions(ingestion);
  }
}
