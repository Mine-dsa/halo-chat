package cc.minedsa.halochat.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import reactor.core.publisher.Flux;
import run.halo.app.core.extension.Role;
import run.halo.app.core.user.service.RoleService;
import run.halo.app.extension.Metadata;

@ExtendWith(MockitoExtension.class)
class PermissionServiceTest {

    @Mock
    RoleService roleService;

    @Test
    void recognisesRawUiPermissionOnRoleTemplateWithEmptyAggregatedList() {
        var metadata = new Metadata();
        metadata.setName("halo-chat-role-manage");
        metadata.setAnnotations(new HashMap<>(java.util.Map.of(
            Role.UI_PERMISSIONS_ANNO, "[\"plugin:chat:view\", \"plugin:chat:manage\"]\n",
            Role.UI_PERMISSIONS_AGGREGATED_ANNO, "[]"
        )));
        var role = new Role();
        role.setMetadata(metadata);
        when(roleService.getRolesByUsername("manager")).thenReturn(Flux.just("halo-chat-role-manage"));
        when(roleService.listPermissions(anySet())).thenReturn(Flux.fromIterable(List.of(role)));
        var service = new PermissionService(roleService);
        var identity = new Identity(Identity.Type.USER, "manager", "Manager", null, false);
        assertThat(service.canManage(identity).block()).isTrue();
    }

    @Test
    void doesNotGrantManageForViewOnlyOrGuestIdentities() {
        var metadata = new Metadata();
        metadata.setName("viewer");
        metadata.setAnnotations(new HashMap<>(java.util.Map.of(
            Role.UI_PERMISSIONS_ANNO, "[\"plugin:chat:view\"]"
        )));
        var role = new Role();
        role.setMetadata(metadata);
        when(roleService.getRolesByUsername("viewer")).thenReturn(Flux.just("viewer"));
        when(roleService.listPermissions(anySet())).thenReturn(Flux.fromIterable(List.of(role)));
        var service = new PermissionService(roleService);
        assertThat(service.canManage(
            new Identity(Identity.Type.USER, "viewer", "Viewer", null, false)).block()).isFalse();
        assertThat(service.canManage(
            new Identity(Identity.Type.GUEST, "chat-guest-1", "Guest", null, false)).block()).isFalse();
    }
}
