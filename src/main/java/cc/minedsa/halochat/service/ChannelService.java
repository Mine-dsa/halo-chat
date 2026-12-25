package cc.minedsa.halochat.service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import run.halo.app.core.extension.User;
import run.halo.app.extension.ListOptions;
import run.halo.app.extension.Metadata;
import run.halo.app.extension.ReactiveExtensionClient;
import cc.minedsa.halochat.Constants;
import cc.minedsa.halochat.config.SettingsService;
import cc.minedsa.halochat.extension.ChatChannel;
import cc.minedsa.halochat.support.ChatException;
import cc.minedsa.halochat.support.TextRules;

/**
 * Channel CRUD and access control.
 *
 * @author mine-dsa
 * @since 1.0.0
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ChannelService {

    private final ReactiveExtensionClient client;
    private final SettingsService settingsService;

    /** Creates the built-in public channel when it does not exist yet. */
    public Mono<Void> ensurePublicChannel() {
        return client.fetch(ChatChannel.class, Constants.PUBLIC_CHANNEL_NAME)
            .flatMap(channel -> {
                var spec = channel.getSpec();
                var changed = false;
                if (spec.getType() != ChatChannel.Type.PUBLIC) {
                    spec.setType(ChatChannel.Type.PUBLIC);
                    changed = true;
                }
                if (!Boolean.TRUE.equals(spec.getProtectedChannel())) {
                    spec.setProtectedChannel(true);
                    changed = true;
                }
                if (spec.getVisibility() == null) {
                    spec.setVisibility(ChatChannel.AccessPolicy.EVERYONE);
                    changed = true;
                }
                if (spec.getPostPolicy() == null) {
                    spec.setPostPolicy(ChatChannel.AccessPolicy.EVERYONE);
                    changed = true;
                }
                return changed ? client.update(channel).thenReturn(channel) : Mono.just(channel);
            })
            .switchIfEmpty(Mono.defer(this::createPublicChannel))
            .then();
    }

    private Mono<ChatChannel> createPublicChannel() {
        var channel = new ChatChannel();
        var metadata = new Metadata();
        metadata.setName(Constants.PUBLIC_CHANNEL_NAME);
        channel.setMetadata(metadata);
        var spec = new ChatChannel.Spec();
        spec.setType(ChatChannel.Type.PUBLIC);
        spec.setDisplayName(Constants.PUBLIC_CHANNEL_DISPLAY_NAME);
        spec.setDescription("所有人都可以加入的公共聊天频道");
        spec.setProtectedChannel(true);
        spec.setVisibility(ChatChannel.AccessPolicy.EVERYONE);
        spec.setPostPolicy(ChatChannel.AccessPolicy.EVERYONE);
        spec.setOwner("system");
        channel.setSpec(spec);
        return client.create(channel)
            .onErrorResume(error -> client.fetch(ChatChannel.class, Constants.PUBLIC_CHANNEL_NAME));
    }

    public Mono<ChatChannel> requireChannel(String name) {
        if (!StringUtils.hasText(name)) {
            return Mono.error(ChatException.badRequest("频道名称不能为空"));
        }
        return client.fetch(ChatChannel.class, name)
            .filter(channel -> channel.getMetadata().getDeletionTimestamp() == null)
            .switchIfEmpty(Mono.error(ChatException.notFound("频道不存在")));
    }

    public Flux<ChatChannel> listAll() {
        return client.listAll(ChatChannel.class, ListOptions.builder().build(),
                Sort.by(Sort.Order.desc("metadata.creationTimestamp")))
            .filter(channel -> channel.getMetadata().getDeletionTimestamp() == null);
    }

    /** Channels visible to the given identity, public channel first. */
    public Flux<ChatChannel> listVisible(Identity identity) {
        return listAll()
            .filter(channel -> canRead(identity, channel))
            .sort(channelComparator());
    }

    public Mono<ChatChannel> requireReadable(Identity identity, String name) {
        return requireChannel(name)
            .filter(channel -> canRead(identity, channel))
            .switchIfEmpty(Mono.error(ChatException.forbidden("没有权限查看该频道")));
    }

    public Mono<ChatChannel> requirePostable(Identity identity, String name) {
        return requireChannel(name)
            .filter(channel -> canRead(identity, channel))
            .switchIfEmpty(Mono.error(ChatException.forbidden("没有权限在该频道发言")))
            .flatMap(channel -> canPost(identity, channel).flatMap(allowed ->
                allowed ? Mono.just(channel) : Mono.error(ChatException.forbidden("没有权限在该频道发言"))));
    }

    public boolean canRead(Identity identity, ChatChannel channel) {
        if (channel == null || identity == null) {
            return false;
        }
        if (identity.canManage()) {
            return true;
        }
        var visibility = channel.getSpec().getVisibility() == null
            ? ChatChannel.AccessPolicy.AUTHENTICATED : channel.getSpec().getVisibility();
        return switch (visibility) {
            case EVERYONE -> true;
            case AUTHENTICATED -> identity.isUser();
            case MEMBERS -> identity.isUser() && isMember(identity, channel);
        };
    }

    public Mono<Boolean> canPost(Identity identity, ChatChannel channel) {
        if (identity == null || channel == null) {
            return Mono.just(false);
        }
        if (identity.canManage()) {
            return Mono.just(true);
        }
        var spec = channel.getSpec();
        if (identity.isAnonymous()) {
            return Mono.just(false);
        }
        if (identity.isGuest()) {
            if (spec.getPostPolicy() != ChatChannel.AccessPolicy.EVERYONE) {
                return Mono.just(false);
            }
            return settingsService.general()
                .map(general -> Boolean.TRUE.equals(general.getGuestEnabled()));
        }
        var postPolicy = spec.getPostPolicy() == null
            ? ChatChannel.AccessPolicy.AUTHENTICATED : spec.getPostPolicy();
        return Mono.just(switch (postPolicy) {
            case EVERYONE, AUTHENTICATED -> true;
            case MEMBERS -> isMember(identity, channel);
        });
    }

    public boolean isMember(Identity identity, ChatChannel channel) {
        var members = channel.getSpec().getMembers();
        return identity != null && identity.name() != null && members != null
            && members.contains(identity.name());
    }

    public Mono<ChatChannel> create(ChannelCreateCommand command) {
        var type = command.type() == null ? ChatChannel.Type.GROUP : command.type();
        if (type == ChatChannel.Type.PUBLIC) {
            return Mono.error(ChatException.badRequest("只能创建群组或话题"));
        }
        var channel = new ChatChannel();
        var metadata = new Metadata();
        metadata.setGenerateName("chat-channel-");
        channel.setMetadata(metadata);
        var spec = new ChatChannel.Spec();
        spec.setType(type);
        spec.setVisibility(command.visibility() == null
            ? ChatChannel.AccessPolicy.AUTHENTICATED : command.visibility());
        spec.setPostPolicy(command.postPolicy() == null
            ? ChatChannel.AccessPolicy.AUTHENTICATED : command.postPolicy());
        spec.setComposerMode(command.composerMode() == null
            ? ChatChannel.ComposerMode.INHERIT : command.composerMode());
        spec.setOwner(command.owner());
        channel.setSpec(spec);
        return validateAndApplySpec(channel, command, true)
            .then(Mono.defer(() -> client.create(channel)));
    }

    public Mono<ChatChannel> update(String name, ChannelCreateCommand command) {
        return requireChannel(name).flatMap(channel -> {
            var protectedChannel = isPublicChannel(channel)
                || Boolean.TRUE.equals(channel.getSpec().getProtectedChannel());
            if (protectedChannel) {
                // The built-in channel keeps its unique PUBLIC type and cannot
                // be dissolved, but administrators may still tune who can view
                // it, who can speak, its member list and composer mode.
                if (command.type() != null && command.type() != ChatChannel.Type.PUBLIC) {
                    return Mono.error(ChatException.badRequest("公共频道的类型固定，不能修改"));
                }
            } else if (command.type() == ChatChannel.Type.PUBLIC) {
                return Mono.error(ChatException.badRequest("普通频道只能设置为群组或话题"));
            }
            return validateAndApplySpec(channel, command, false)
                .then(Mono.defer(() -> client.update(channel)));
        });
    }

    public Mono<ChatChannel> updateAnnouncement(String name, String content, String updatedBy) {
        return requireChannel(name).flatMap(channel -> {
            var announcement = new ChatChannel.Announcement();
            var normalized = TextRules.optional(content, 1000, "公告不能超过 1000 个字符");
            if (normalized != null) {
                announcement.setContent(normalized);
                announcement.setUpdatedAt(Instant.now());
                announcement.setUpdatedBy(StringUtils.hasText(updatedBy) ? updatedBy : "system");
                channel.getSpec().setAnnouncement(announcement);
            } else {
                channel.getSpec().setAnnouncement(null);
            }
            return client.update(channel);
        });
    }

    public Mono<ChatChannel> requireChannelForAdmin(String name) {
        return requireChannel(name);
    }

    public Mono<Void> touchLastMessage(String channelName, Instant at) {
        return client.fetch(ChatChannel.class, channelName)
            .flatMap(channel -> {
                var spec = channel.getSpec();
                if (spec.getLastMessageAt() != null && spec.getLastMessageAt().isAfter(at)) {
                    return Mono.empty();
                }
                spec.setLastMessageAt(at);
                return client.update(channel).then();
            })
            .onErrorResume(error -> {
                log.debug("Failed to update last message time of channel {}", channelName, error);
                return Mono.empty();
            });
    }

    public Mono<List<ChatChannel>> sortedListVisible(Identity identity) {
        return listVisible(identity).collectList();
    }

    public Comparator<ChatChannel> channelComparator() {
        return Comparator
            .comparing((ChatChannel channel) ->
                channel.getSpec().getType() != ChatChannel.Type.PUBLIC)
            .thenComparing(channel -> {
                var last = channel.getSpec().getLastMessageAt();
                return last == null ? Instant.EPOCH : last;
            }, Comparator.reverseOrder())
            .thenComparing(channel -> channel.getMetadata().getCreationTimestamp(),
                Comparator.nullsLast(Comparator.reverseOrder()));
    }

    private Mono<Void> validateAndApplySpec(ChatChannel channel, ChannelCreateCommand command,
                                            boolean creating) {
        var spec = channel.getSpec();
        if (creating || command.displayName() != null) {
            var displayName = TextRules.required(command.displayName(), 60,
                "频道名称不能为空", "频道名称不能超过 60 个字符");
            spec.setDisplayName(displayName);
        }
        if (command.description() != null) {
            spec.setDescription(TextRules.optional(command.description(), 500,
                "频道简介不能超过 500 个字符"));
        }
        if (command.avatar() != null) {
            spec.setAvatar(normalizeAvatar(command.avatar()));
        }
        if (command.type() != null && !creating) {
            spec.setType(command.type());
        }
        if (command.visibility() != null) {
            spec.setVisibility(command.visibility());
        }
        if (command.postPolicy() != null) {
            spec.setPostPolicy(command.postPolicy());
        }
        if (command.composerMode() != null) {
            spec.setComposerMode(command.composerMode());
        }
        var finalVisibility = command.visibility() != null
            ? command.visibility() : spec.getVisibility();
        var finalPostPolicy = command.postPolicy() != null
            ? command.postPolicy() : spec.getPostPolicy();
        Mono<Void> membersUpdate = Mono.empty();
        if (command.members() != null) {
            var members = command.members().stream()
                .filter(StringUtils::hasText)
                .map(String::strip)
                .distinct()
                .toList();
            membersUpdate = validateMembers(members).doOnNext(spec::setMembers).then();
        }
        return membersUpdate.then(Mono.defer(() -> {
            if (finalVisibility == ChatChannel.AccessPolicy.MEMBERS
                || finalPostPolicy == ChatChannel.AccessPolicy.MEMBERS) {
                var members = spec.getMembers();
                if (members == null || members.isEmpty()) {
                    return Mono.error(ChatException.badRequest(
                        "仅指定成员可见或发言时，至少需要一位有效成员"));
                }
            }
            return Mono.empty();
        }));
    }

    private Mono<List<String>> validateMembers(List<String> members) {
        if (members.isEmpty()) {
            return Mono.just(new ArrayList<>());
        }
        if (members.size() > 500) {
            return Mono.error(ChatException.badRequest("指定成员不能超过 500 人"));
        }
        return Flux.fromIterable(members)
            .concatMap(username -> client.fetch(User.class, username)
                .switchIfEmpty(Mono.error(ChatException.badRequest("成员不存在: " + username)))
                .thenReturn(username))
            .collectList();
    }

    private static String normalizeAvatar(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        var value = raw.strip();
        if (value.length() > 500) {
            throw ChatException.badRequest("频道头像地址过长");
        }
        if (value.chars().anyMatch(codePoint -> Character.isISOControl(codePoint)
            || Character.isWhitespace(codePoint))) {
            throw ChatException.badRequest("频道头像地址格式不正确");
        }
        if (value.startsWith("/") && !value.startsWith("//") && !value.contains("\\")) {
            return value;
        }
        try {
            var uri = java.net.URI.create(value);
            var scheme = uri.getScheme();
            if (uri.getHost() != null && ("https".equalsIgnoreCase(scheme)
                || "http".equalsIgnoreCase(scheme))) {
                return value;
            }
        } catch (IllegalArgumentException ignored) {
            // rejected below
        }
        throw ChatException.badRequest("频道头像仅支持站内路径或 http(s) 地址");
    }

    /**
     * Command object used by admin create/update endpoints.
     */
    public record ChannelCreateCommand(
        ChatChannel.Type type,
        String displayName,
        String description,
        String avatar,
        ChatChannel.AccessPolicy visibility,
        ChatChannel.AccessPolicy postPolicy,
        List<String> members,
        ChatChannel.ComposerMode composerMode,
        String owner) {
    }

    public String publicChannelName() {
        return Constants.PUBLIC_CHANNEL_NAME;
    }

    public boolean isPublicChannel(ChatChannel channel) {
        return channel != null && Objects.equals(Constants.PUBLIC_CHANNEL_NAME,
            channel.getMetadata().getName());
    }
}
