# Phase14A — PostgreSQL endpoint inventory

Source: web/server/src/db/routes/postgresRoutes.ts. Static classification, not live network exposure or comprehensive authorization proof. Alias routes are intentionally retained in this inventory. All paths prefixed /api/v1.

| Method | Path | Boundary | Source line |
| --- | --- | --- | --- |
| GET | /api/v1/health | PUBLIC | 162 |
| GET | /api/v1/auth/me | AUTHENTICATED USER / DESKTOP bearer | 180 |
| GET | /api/v1/auth/google/config | PUBLIC | 190 |
| POST | /api/v1/auth/google/exchange | PUBLIC | 203 |
| POST | /api/v1/auth/dev-session | DEV — production conditional only (C2) | 257 |
| GET | /api/v1/web-auth/google/start | PUBLIC | 304 |
| GET | /api/v1/web-auth/google/callback | PUBLIC | 311 |
| GET | /api/v1/web-auth/session | SESSION; logout conditional CSRF | 345 |
| POST | /api/v1/web-auth/logout | SESSION; logout conditional CSRF | 368 |
| GET | /api/v1/portal/overview | WEB SESSION; mutation CSRF | 416 |
| GET | /api/v1/portal/licenses | WEB SESSION; mutation CSRF | 428 |
| POST | /api/v1/portal/licenses/claim | WEB SESSION; mutation CSRF | 436 |
| GET | /api/v1/portal/devices | WEB SESSION; mutation CSRF | 444 |
| POST | /api/v1/portal/devices/:id/release | WEB SESSION; mutation CSRF | 452 |
| GET | /api/v1/portal/releases | WEB SESSION; mutation CSRF | 466 |
| GET | /api/v1/public/plans | PUBLIC | 481 |
| GET | /api/v1/public/releases/latest | PUBLIC | 489 |
| GET | /api/v1/users/:id | AUTHENTICATED USER / DESKTOP bearer | 505 |
| GET | /api/v1/plans | PUBLIC | 522 |
| GET | /api/v1/plans/:id | PUBLIC | 529 |
| GET | /api/v1/licenses/me | AUTHENTICATED USER / DESKTOP bearer | 542 |
| POST | /api/v1/licenses/activate | AUTHENTICATED USER / DESKTOP bearer | 566 |
| POST | /api/v1/licenses/verify | AUTHENTICATED USER / DESKTOP bearer | 591 |
| POST | /api/v1/licenses/release | AUTHENTICATED USER / DESKTOP bearer | 621 |
| GET | /api/v1/licenses | ADMIN bearer | 649 |
| POST | /api/v1/licenses | ADMIN bearer | 663 |
| PATCH | /api/v1/licenses/:id/status | ADMIN bearer | 701 |
| GET | /api/v1/devices | AUTHENTICATED USER / DESKTOP bearer | 729 |
| POST | /api/v1/devices/register | AUTHENTICATED USER / DESKTOP bearer | 736 |
| POST | /api/v1/devices/:id/deactivate | AUTHENTICATED USER / DESKTOP bearer | 763 |
| POST | /api/v1/resources/validate | AUTHENTICATED USER / DESKTOP bearer | 782 |
| POST | /api/v1/resources/accounts | AUTHENTICATED USER / DESKTOP bearer | 810 |
| POST | /api/v1/resources/groups | AUTHENTICATED USER / DESKTOP bearer | 838 |
| POST | /api/v1/resources/presets | AUTHENTICATED USER / DESKTOP bearer | 866 |
| GET | /api/v1/resources/usage | AUTHENTICATED USER / DESKTOP bearer | 894 |
| GET | /api/v1/versions | PUBLIC | 935 |
| POST | /api/v1/versions | ADMIN bearer | 942 |
| GET | /api/v1/versions/latest | PUBLIC | 953 |
| GET | /api/v1/updates/check | PUBLIC | 965 |
| GET | /api/v1/admin/commerce/pricing | ADMIN bearer | 996 |
| POST | /api/v1/admin/commerce/founder/reconcile | ADMIN bearer | 1004 |
| GET | /api/v1/admin/license-inventory/batches | ADMIN bearer | 1012 |
| POST | /api/v1/admin/license-inventory/batches | ADMIN bearer | 1026 |
| GET | /api/v1/admin/license-inventory/batches/:id | ADMIN bearer | 1039 |
| POST | /api/v1/admin/license-inventory/allocations/:id/release | ADMIN bearer | 1047 |
| PATCH | /api/v1/admin/license-inventory/channels/:id/status | ADMIN bearer | 1059 |
| GET | /api/v1/admin/license-inventory/summary | ADMIN bearer | 1070 |
| GET | /api/v1/admin/license-inventory/items | ADMIN bearer | 1078 |
| GET | /api/v1/admin/license-batches | ADMIN bearer | 1096 |
| POST | /api/v1/admin/license-batches | ADMIN bearer | 1110 |
| GET | /api/v1/admin/license-batches/:id | ADMIN bearer | 1123 |
| POST | /api/v1/admin/license-allocations/:id/release | ADMIN bearer | 1131 |
| GET | /api/v1/admin/sales-channels | ADMIN bearer | 1143 |
| PATCH | /api/v1/admin/sales-channels/:id/status | ADMIN bearer | 1150 |
| GET | /api/v1/admin/license-inventory | ADMIN bearer | 1161 |
| GET | /api/v1/admin/overview | ADMIN bearer | 1178 |
| GET | /api/v1/admin/users | ADMIN bearer | 1211 |
| GET | /api/v1/admin/users/:id | ADMIN bearer | 1224 |
| PATCH | /api/v1/admin/users/:id/status | ADMIN bearer | 1234 |
| PATCH | /api/v1/admin/users/:id/role | ADMIN bearer | 1252 |
| GET | /api/v1/admin/licenses | ADMIN bearer | 1265 |
| POST | /api/v1/admin/licenses | ADMIN bearer | 1279 |
| PATCH | /api/v1/admin/licenses/:id/status | ADMIN bearer | 1304 |
| GET | /api/v1/admin/devices | ADMIN bearer | 1318 |
| PATCH | /api/v1/admin/devices/:id/status | ADMIN bearer | 1330 |
| POST | /api/v1/admin/devices/:id/release | ADMIN bearer | 1344 |
| GET | /api/v1/admin/audit-logs | ADMIN bearer | 1354 |
| GET | /api/v1/admin/settings/commerce | ADMIN bearer | 1366 |
| PUT | /api/v1/admin/settings/commerce | ADMIN bearer | 1373 |
| GET | /api/v1/admin/settings/notifications | ADMIN bearer | 1380 |
| PUT | /api/v1/admin/settings/notifications | ADMIN bearer | 1387 |
| GET | /api/v1/admin/promotions | ADMIN bearer | 1394 |
| POST | /api/v1/admin/promotions | ADMIN bearer | 1401 |
| PUT | /api/v1/admin/promotions/:id | ADMIN bearer | 1408 |

Non-API application routes also include /robots.txt, /sitemap.xml, public SPA fallback, /admin static dashboard and static assets. Full legacy SQLite endpoint parity is outside this post-cutover inventory; production fallback to that router is finding H2.

