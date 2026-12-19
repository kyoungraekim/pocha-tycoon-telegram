# Pocha Tycoon — Telegram Stars backend

Free hosting: Cloudflare Workers free plan + Workers KV (no paid account needed; a free Cloudflare account login is required once).

## Deploy (owner only — token never goes in chat or git)
1. Create free account at cloudflare.com, install wrangler: `npm i -g wrangler`, `wrangler login`
2. `wrangler kv namespace create DB` → put the id in wrangler.toml
3. `wrangler secret put BOT_TOKEN` (paste token from @BotFather at the prompt; consider /revoke first if it was ever shared)
4. `wrangler secret put WEBHOOK_SECRET` and `wrangler secret put ADMIN_SECRET` (long random strings)
5. `wrangler deploy` → note the https://pocha-tycoon-stars.<account>.workers.dev URL
6. Set webhook (replace placeholders locally, do not share):
   `curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" -d url=<WORKER_URL>/webhook -d secret_token=<WEBHOOK_SECRET> -d 'allowed_updates=["message","pre_checkout_query"]'`
7. In game index.html set `STARS_API_BASE = "<WORKER_URL>"` and push (GitHub Pages redeploys).
8. BotFather: /setcommands add `paysupport - Payment support and refunds`.

Flow: game → POST /api/invoice (initData HMAC-validated, server-side price) → openInvoice → pre_checkout_query answered <10s → successful_payment grants entitlement in KV (idempotent by order status) → game polls /api/entitlements and applies item.
Refunds: POST /admin/refund {orderId} with Bearer ADMIN_SECRET → refundStarPayment; refunded_payment webhook revokes entitlement.
