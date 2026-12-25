package cc.minedsa.halochat.endpoint;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import cc.minedsa.halochat.extension.ChatChannel;
import cc.minedsa.halochat.support.ChatException;
import org.junit.jupiter.api.Test;

class ChannelCommandTest {

    @Test
    void createDefaultsAreAppliedOnlyWhenCreating() {
        var command = new ChatAdminEndpoint.ChannelCommand(
            null, "新频道", null, null, null, null, null, null);
        var created = command.toChannelCommand("admin", true);
        assertThat(created.type()).isEqualTo(ChatChannel.Type.GROUP);
        assertThat(created.visibility()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(created.postPolicy()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(created.composerMode()).isEqualTo(ChatChannel.ComposerMode.INHERIT);
        assertThat(created.owner()).isEqualTo("admin");
    }

    @Test
    void omittedPatchFieldsStayNullInsteadOfResettingTheChannel() {
        var command = new ChatAdminEndpoint.ChannelCommand(
            null, null, "只更新简介", null, null, null, null, null);
        var patch = command.toChannelCommand(null, false);
        assertThat(patch.type()).isNull();
        assertThat(patch.description()).isEqualTo("只更新简介");
        assertThat(patch.visibility()).isNull();
        assertThat(patch.postPolicy()).isNull();
        assertThat(patch.composerMode()).isNull();
        assertThat(patch.members()).isNull();
        assertThat(patch.owner()).isNull();
    }

    @Test
    void explicitPatchValuesAreParsedIncludingType() {
        var command = new ChatAdminEndpoint.ChannelCommand(
            "topic", "改名", "简介", null, "EVERYONE", "AUTHENTICATED",
            java.util.List.of("alice"), "HALO_COMMENT");
        var patch = command.toChannelCommand(null, false);
        assertThat(patch.type()).isEqualTo(ChatChannel.Type.TOPIC);
        assertThat(patch.visibility()).isEqualTo(ChatChannel.AccessPolicy.EVERYONE);
        assertThat(patch.postPolicy()).isEqualTo(ChatChannel.AccessPolicy.AUTHENTICATED);
        assertThat(patch.composerMode()).isEqualTo(ChatChannel.ComposerMode.HALO_COMMENT);
        assertThat(patch.members()).containsExactly("alice");
    }

    @Test
    void invalidEnumsAreRejectedInsteadOfSilentlyIgnored() {
        assertThatThrownBy(() -> new ChatAdminEndpoint.ChannelCommand(
            "unknown", null, null, null, null, null, null, null)
            .toChannelCommand(null, false))
            .isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> new ChatAdminEndpoint.ChannelCommand(
            null, null, null, null, "NOBODY", null, null, null)
            .toChannelCommand(null, false))
            .isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> new ChatAdminEndpoint.ChannelCommand(
            null, null, null, null, null, null, null, "RICH_TEXT")
            .toChannelCommand(null, false))
            .isInstanceOf(ChatException.class);
    }
}
