"""Run legacy panel extras without reapplying patches migrated into C.le."""


def apply_extra_runtime_patches(root, resource_path, node_command, hidden_kwargs, log):
    """所有扩展补丁均已迁移进 cle-core 内核，这里不再需要额外应用任何补丁。"""
    log("  补丁扩展: 已全部迁移至内核，无需应用")
    return True
