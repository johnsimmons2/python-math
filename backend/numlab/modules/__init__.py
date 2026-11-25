"""Pluggable math modules. Importing a module registers its classes, properties and sequences.

To add a module: create ``numlab/modules/<name>.py`` (or a package) using the decorators in
``numlab.core.registry``. It is picked up automatically at startup.
"""

from __future__ import annotations

import importlib
import pkgutil

_loaded = False


def load_all():
    global _loaded
    if _loaded:
        return
    for m in pkgutil.iter_modules(__path__):
        importlib.import_module(f"{__name__}.{m.name}")
    from numlab.core.registry import REGISTRY

    REGISTRY.finalize()
    _loaded = True
