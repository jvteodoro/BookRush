package com.bookrush.publisherservice.api;
import static org.mockito.Mockito.*;
import com.bookrush.publisherservice.*;
import com.bookrush.platform.core.TechnicalIdentity;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
class PublisherWorkflowFixture {
  final JdbcTemplate db=mock(JdbcTemplate.class);
  final PublisherIngestionClient ingestion=mock(PublisherIngestionClient.class);
  final PublisherOwnership ownership=mock(PublisherOwnership.class);
  final UUID id=UUID.randomUUID(),book=UUID.randomUUID();
  final TechnicalIdentity owner=new TechnicalIdentity(PublisherTestIdentity.PRODUCT,"owner");
  final PublisherController controller;
  PublisherWorkflowFixture() {
    var tx=mock(PlatformTransactionManager.class);
    when(tx.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
    controller=new PublisherController(db,ingestion,mock(BehaviorEventPublisher.class),PublisherTestIdentity.identities(),ownership,tx,new ObjectMapper());
  }
  PublisherOwnership.Submission state(String state) {return new PublisherOwnership.Submission(id,"owner","My book",state,book,true,owner);}
}
