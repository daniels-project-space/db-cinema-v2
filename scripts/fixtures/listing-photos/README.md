# Listing photo test fixtures

These JPEGs are local-only browser-test fixtures so `test-customer-workspace-browser.cjs` can verify real product photography without depending on external image hosts at test time. They are served only by that test's localhost server; application components continue to render the photo URL supplied by each live listing.

Sources, fetched 2026-12-13:

- `sony-fx3-16-35mm-kit.jpg` — DB Cinema's `Sony FX3 with 16–35mm GM Lens` listing photo (listing 1029315): https://img.hygglo.com/products/274ac078-e211-4269-ab0e-c607b8cc8c28.png?cs=strip&fm=pjpg&q=70
- `sony-24-70mm-lens.jpg` — DB Cinema's `Sony 24–70mm GM + variable ND` listing photo (listing 1048233): https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1048233/0.jpg
- `sony-fx6-alternative.jpg` — image used by the synthetic FX6 alternative in this test: https://hygglo.imgix.net/fat-llama/products/sony-fx6-cinema-camera--07071429.jpg?auto=compress%2Cformat&auto=enhance&cs=strip&fit=clip&fm=pjpg&h=630&mark=%2Fstatic%2Fhygglo_logo_transparent_bg.png&mark-align=bottom%2Cright&mark-pad=30&mark-w=280&q=70&w=1200
