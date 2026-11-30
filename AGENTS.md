# Project architecture

- Preserve the existing multi-entry Vanilla JS Vite architecture; do not replace the app with a framework scaffold.
- Checkout protocol 2 signs cart and line-price fingerprints, rechecks products at creation, and atomically writes orders plus server-only checkout_requests through restricted RPC; this prevents silent repricing, stranded reservations, and duplicate orders on retries.
- Checkout notification work uses a persisted completion flag and lease; retries can recover interrupted dispatch, but external delivery is not guaranteed exactly once.
- During manual TimeWeb rollout, legacy checkout may create only when every submitted line price and totals match the server; changed prices fail closed so old tabs cannot silently accept new prices.
- Price management writes only products.price_rub under existing has_role RLS and compares the actual giftboxopt.ru snapshot; downloading an update is never reported as publishing it.
- Price-only admin exports preserve published media and refuse changed catalog membership; use the complete catalog exporter for additions or removals.
- Keep all Tailwind directives and pricing semantic tokens in src/styles/tailwind.css, preserving the existing import cascade.
- TimeWeb deployment stays manual until the owner provides an authorized publishing connection; Lovable publishing is not TimeWeb publishing.
- Keep seasonal homepage images locally in public/images with a classic backup and versioned URL; manual TimeWeb releases must not depend on an external image CDN.
- Deny direct client order insertion and require authenticated has_role checks for legacy-price/settings writes and media deletion; preserve trusted service checkout and avoid guest-customizer restrictions without a compatible release.- Color surcharge rules live in js/services/colorRules.js; the server uses a byte-identical copy (test enforces it) so storefront and checkout never diverge on price.
- Changes to order-processing are prepared in staging/order-processing/ and copied in only with owner approval, because saving files under supabase/functions publishes the function.
