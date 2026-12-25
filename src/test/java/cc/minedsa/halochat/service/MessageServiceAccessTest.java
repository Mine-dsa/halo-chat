package cc.minedsa.halochat.service;

import static org.assertj.core.api.Assertions.assertThat;

import cc.minedsa.halochat.extension.ChatMessage;
import org.junit.jupiter.api.Test;
import run.halo.app.extension.Metadata;

class MessageServiceAccessTest {

    @Test
    void onlyAuthorOfOwnPlainUserMessageCanEditOrDelete() {
        var identity = new Identity(Identity.Type.USER, "alice", "Alice", null, false);
        assertThat(MessageService.isAuthor(identity,
            message(ChatMessage.SenderType.USER, ChatMessage.SourceType.BUILTIN, "alice"))).isTrue();
        assertThat(MessageService.isAuthor(identity,
            message(ChatMessage.SenderType.USER, ChatMessage.SourceType.BUILTIN, "bob"))).isFalse();
    }

    @Test
    void identityTypeCollisionCannotClaimGuestSystemOrMirroredMessages() {
        var user = new Identity(Identity.Type.USER, "shared-name", "User", null, false);
        assertThat(MessageService.isAuthor(user,
            message(ChatMessage.SenderType.GUEST, ChatMessage.SourceType.BUILTIN, "shared-name")))
            .isFalse();
        assertThat(MessageService.isAuthor(user,
            message(ChatMessage.SenderType.SYSTEM, ChatMessage.SourceType.BUILTIN, "shared-name")))
            .isFalse();
        assertThat(MessageService.isAuthor(user,
            message(ChatMessage.SenderType.USER, ChatMessage.SourceType.COMMENT, "shared-name")))
            .isFalse();
    }

    @Test
    void adminImpersonatedMessagesAreManagedOnlyByModerators() {
        var target = new Identity(Identity.Type.USER, "alice", "Alice", null, false);
        assertThat(MessageService.isAuthor(target,
            message(ChatMessage.SenderType.USER, ChatMessage.SourceType.ADMIN, "alice"))).isFalse();
        var guest = new Identity(Identity.Type.GUEST, "alice", "Guest", null, false);
        assertThat(MessageService.isAuthor(guest,
            message(ChatMessage.SenderType.GUEST, ChatMessage.SourceType.BUILTIN, "alice"))).isFalse();
    }

    private static ChatMessage message(ChatMessage.SenderType senderType,
                                       ChatMessage.SourceType source, String senderName) {
        var message = new ChatMessage();
        var metadata = new Metadata();
        metadata.setName("chat-msg-test");
        message.setMetadata(metadata);
        var spec = new ChatMessage.Spec();
        spec.setChannel("public");
        spec.setSenderType(senderType);
        spec.setSource(source);
        spec.setSenderName(senderName);
        message.setSpec(spec);
        return message;
    }
}
