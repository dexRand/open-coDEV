# open-coDEV Shop

The Shop webview is tracked in issue #1. This directory currently contains the
generated catalog under `catalog/`.

Regenerate after changing a manifest:

```bash
python3 scripts/shop_catalog.py
python3 scripts/shop_catalog.py --check
```

Do not edit `catalog/*.json` by hand.
