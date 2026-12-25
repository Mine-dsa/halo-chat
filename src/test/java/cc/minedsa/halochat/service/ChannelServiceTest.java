package cc.minedsa.halochat.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cc.minedsa.halochat.config.ChatSettings;
import cc.minedsa.halochat.config.SettingsService;
import cc.minedsa.halochat.extension.ChatChannel;
import cc.minedsa.halochat.support.ChatException;
import java.util.List;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;
import run.halo.app.core.extension.User;
import run.halo.app.extension.Metadata;
import run.halo.app.extension.ReactiveExtensionClient;

@ExtendWith(MockitoExtension.class)
class ChannelServiceTest {

    @Mock
    ReactiveExtensionClient client;

    @Mock
    SettingsService settingsService;

    ChannelService service;

    @BeforeEach
    void setUp() {
        service = new ChannelService(client, settingsService);
    }

    @Test
    void guestCannotPostIntoAuthenticatedChannelEvenWhenPostPolicyIsEveryone() {
        var channel = channel("members", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.AUTHENTICATED, ChatChannel.AccessPolicy.EVERYONE);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.requirePostable(guest(), "members"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
    }

    @Test
    void nonMemberCannotPostIntoMembersOnlyChannelDespiteBroaderPostPolicy() {
        var channel = channel("members", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.EVERYONE);
        channel.getSpec().setMembers(List.of("bob"));
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.requirePostable(user("alice"), "members"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
    }

    @Test
    void memberCanPostWhenReadableAndPostPolicyAllowsMembers() {
        var channel = channel("members", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.MEMBERS);
        channel.getSpec().setMembers(List.of("alice"));
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.requirePostable(user("alice"), "members"))
            .assertNext(result -> assertThat(result.getMetadata().getName()).isEqualTo("members"))
            .verifyComplete();
    }

    @Test
    void publicGuestPostingHonoursGuestSwitch() {
        var channel = channel("public", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.EVERYONE);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        var enabled = SettingsService.normalizeGeneral(null);
        when(settingsService.general()).thenReturn(Mono.just(enabled));
        StepVerifier.create(service.requirePostable(guest(), "public"))
            .expectNext(channel).verifyComplete();
        var disabled = new ChatSettings.General();
        disabled.setGuestEnabled(false);
        when(settingsService.general()).thenReturn(Mono.just(SettingsService.normalizeGeneral(disabled)));
        StepVerifier.create(service.requirePostable(guest(), "public"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
    }

    @Test
    void nullLegacyPoliciesDefaultSafelyInsteadOfThrowing() {
        var channel = channel("legacy", ChatChannel.Type.GROUP, null, null);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.requirePostable(guest(), "legacy"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
        StepVerifier.create(service.requirePostable(user("alice"), "legacy"))
            .expectNext(channel).verifyComplete();
    }

    @Test
    void terminatingChannelIsTreatedAsNotFound() {
        var channel = channel("closing", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.EVERYONE);
        channel.getMetadata().setDeletionTimestamp(Instant.now());
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.requireChannel("closing"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 404)
            .verify();
    }

    @Test
    void updatePersistsTypeAndEveryEditableField() {
        var channel = channel("editable", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.AUTHENTICATED, ChatChannel.AccessPolicy.AUTHENTICATED);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        when(client.update(any(ChatChannel.class))).thenReturn(Mono.just(channel));
        var command = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.TOPIC, "新名称", "新的频道简介", null,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.AUTHENTICATED,
            List.of(), ChatChannel.ComposerMode.HALO_COMMENT, null);
        var updated = service.update("editable", command).block();
        assertThat(updated).isNotNull();
        var spec = updated.getSpec();
        assertThat(spec.getType()).isEqualTo(ChatChannel.Type.TOPIC);
        assertThat(spec.getDisplayName()).isEqualTo("新名称");
        assertThat(spec.getDescription()).isEqualTo("新的频道简介");
        assertThat(spec.getVisibility()).isEqualTo(ChatChannel.AccessPolicy.EVERYONE);
        assertThat(spec.getPostPolicy()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(spec.getComposerMode()).isEqualTo(ChatChannel.ComposerMode.HALO_COMMENT);
        assertThat(spec.getMembers()).isEmpty();
        verify(client).update(channel);
    }

    @Test
    void partialUpdateLeavesUnspecifiedFieldsAlone() {
        var channel = channel("partial", ChatChannel.Type.TOPIC,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.AUTHENTICATED);
        channel.getSpec().setDescription("原简介");
        channel.getSpec().setComposerMode(ChatChannel.ComposerMode.BUILTIN);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        when(client.update(any(ChatChannel.class))).thenReturn(Mono.just(channel));
        var command = new ChannelService.ChannelCreateCommand(
            null, null, "只改简介", null, null, null, null, null, null);
        var updated = service.update("partial", command).block();
        assertThat(updated).isNotNull();
        var spec = updated.getSpec();
        assertThat(spec.getDescription()).isEqualTo("只改简介");
        assertThat(spec.getType()).isEqualTo(ChatChannel.Type.TOPIC);
        assertThat(spec.getVisibility()).isEqualTo(ChatChannel.AccessPolicy.EVERYONE);
        assertThat(spec.getPostPolicy()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(spec.getComposerMode()).isEqualTo(ChatChannel.ComposerMode.BUILTIN);
    }

    @Test
    void protectedPublicChannelKeepsItsTypeAndRejectsBecomingGroupOrTopic() {
        var channel = channel("public", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.EVERYONE);
        channel.getSpec().setProtectedChannel(true);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        when(client.update(any(ChatChannel.class))).thenReturn(Mono.just(channel));
        var invalid = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.GROUP, null, null, null, null, null, null, null, null);
        StepVerifier.create(service.update("public", invalid))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 400)
            .verify();
        verify(client, never()).update(any(ChatChannel.class));
        var valid = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.PUBLIC, "公共频道", "仍可编辑简介", null, null, null, null, null, null);
        var updated = service.update("public", valid).block();
        assertThat(updated).isNotNull();
        assertThat(updated.getSpec().getType()).isEqualTo(ChatChannel.Type.PUBLIC);
        assertThat(updated.getSpec().getDescription()).isEqualTo("仍可编辑简介");
    }

    @Test
    void ordinaryChannelCannotBePromotedToPublicType() {
        var channel = channel("almost-public", ChatChannel.Type.GROUP,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.MEMBERS);
        channel.getSpec().setMembers(List.of("alice"));
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        var command = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.PUBLIC, null, null, null, null, null, null, null, null);
        StepVerifier.create(service.update("almost-public", command))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 400)
            .verify();
        verify(client, never()).update(any(ChatChannel.class));
    }

    @Test
    void builtInPublicChannelKeepsTypeButAllowsVisibilityPostPolicyMembersAndComposerChanges() {
        var channel = channel("public", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.EVERYONE, ChatChannel.AccessPolicy.EVERYONE);
        channel.getSpec().setProtectedChannel(true);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        when(client.fetch(eq(User.class), eq("alice"))).thenReturn(Mono.just(new User()));
        when(client.update(any(ChatChannel.class))).thenReturn(Mono.just(channel));
        var command = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.PUBLIC, "受控公共频道", "管理员可以限制公共频道",
            null, ChatChannel.AccessPolicy.AUTHENTICATED, ChatChannel.AccessPolicy.MEMBERS,
            List.of("alice"), ChatChannel.ComposerMode.BUILTIN, null);
        var updated = service.update("public", command).block();
        assertThat(updated).isNotNull();
        var spec = updated.getSpec();
        assertThat(spec.getType()).isEqualTo(ChatChannel.Type.PUBLIC);
        assertThat(spec.getVisibility()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(spec.getPostPolicy()).isEqualTo(ChatChannel.AccessPolicy.MEMBERS);
        assertThat(spec.getMembers()).containsExactly("alice");
        assertThat(spec.getComposerMode()).isEqualTo(ChatChannel.ComposerMode.BUILTIN);
        assertThat(service.canRead(guest(), updated)).isFalse();
        assertThat(service.canRead(user("alice"), updated)).isTrue();
        assertThat(service.canRead(user("bob"), updated)).isTrue();
        assertThat(service.canPost(user("alice"), updated).block()).isTrue();
        assertThat(service.canPost(user("bob"), updated).block()).isFalse();
        StepVerifier.create(service.requirePostable(guest(), "public"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
        verify(client).update(channel);
    }

    @Test
    void builtInPublicChannelCannotBeTurnedIntoGroup() {
        var channel = channel("public", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.MEMBERS);
        channel.getSpec().setProtectedChannel(true);
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        var command = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.TOPIC, null, null, null, null, null, null, null, null);
        StepVerifier.create(service.update("public", command))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 400)
            .verify();
        verify(client, never()).update(any(ChatChannel.class));
    }

    @Test
    void startupDoesNotOverwriteAdministratorChosenPublicChannelPolicies() {
        var channel = channel("public", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.AUTHENTICATED);
        channel.getSpec().setProtectedChannel(true);
        channel.getSpec().setMembers(List.of("alice"));
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(channel));
        StepVerifier.create(service.ensurePublicChannel())
            .verifyComplete();
        assertThat(channel.getSpec().getVisibility()).isEqualTo(ChatChannel.AccessPolicy.MEMBERS);
        assertThat(channel.getSpec().getPostPolicy()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(channel.getSpec().getMembers()).containsExactly("alice");
        verify(client, never()).update(any(ChatChannel.class));
    }

    @Test
    void malformedPublicTypeOnOrdinaryChannelNeverGrantsEveryoneRead() {
        var malformed = channel("not-the-built-in-channel", ChatChannel.Type.PUBLIC,
            ChatChannel.AccessPolicy.AUTHENTICATED, ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(service.canRead(guest(), malformed)).isFalse();
        assertThat(service.canRead(user("alice"), malformed)).isTrue();
        when(client.fetch(eq(ChatChannel.class), anyString())).thenReturn(Mono.just(malformed));
        StepVerifier.create(service.requirePostable(guest(), "not-the-built-in-channel"))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 403)
            .verify();
    }

    @Test
    void membersPolicyRequiresAtLeastOneValidMember() {
        var command = new ChannelService.ChannelCreateCommand(
            ChatChannel.Type.GROUP, "仅成员频道", null, null,
            ChatChannel.AccessPolicy.MEMBERS, ChatChannel.AccessPolicy.MEMBERS,
            List.of(), ChatChannel.ComposerMode.INHERIT, "admin");
        StepVerifier.create(service.create(command))
            .expectErrorMatches(error -> error instanceof ChatException chat
                && chat.getStatus().value() == 400
                && chat.getMessage().contains("至少需要一位有效成员"))
            .verify();
        verify(client, never()).create(any(ChatChannel.class));
    }

    private static ChatChannel channel(String name, ChatChannel.Type type,
                                       ChatChannel.AccessPolicy visibility,
                                       ChatChannel.AccessPolicy postPolicy) {
        var channel = new ChatChannel();
        var metadata = new Metadata();
        metadata.setName(name);
        channel.setMetadata(metadata);
        var spec = new ChatChannel.Spec();
        spec.setType(type);
        spec.setVisibility(visibility);
        spec.setPostPolicy(postPolicy);
        spec.setDisplayName(name);
        channel.setSpec(spec);
        return channel;
    }

    private static Identity user(String name) {
        return new Identity(Identity.Type.USER, name, name, null, false);
    }

    private static Identity guest() {
        return new Identity(Identity.Type.GUEST, "chat-guest-1", "访客", null, false);
    }
}
