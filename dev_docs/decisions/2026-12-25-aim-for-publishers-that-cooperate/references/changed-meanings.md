# Does the document change when a field's meaning does?

Checked on 2026-12-25. Each row is a published change in what a field returns, where the field kept its place. "Noticed"
means that the field's own type, list of values, nullability or description differs between the documents before and after.
Edits to links do not count. **13 of 28 were noticed.**

The Stripe rows were picked by what each changelog entry says and fixed before any of their fields was looked up, though
after a general comparison of the 2024 and 2026 documents. The GitHub rows were added after that. One author picked and
sorted them all, and 26 come from one publisher, so read the split as an example and not as a rate.

## Stripe

From the [changelog](https://docs.stripe.com/changelog), January 2025 to September 2026. Two more entries had no matching
field in the document, so they are left out: a risk level on `issuing.authorization`, and `reserve.release.reason`.

| Release    | Field                                                       | What changed                                              | Noticed |
| ---------- | ----------------------------------------------------------- | --------------------------------------------------------- | ------- |
| 2025-03-31 | `issuing.authorization.status`                              | Expired ones say `expired`, not `reversed`                | Yes     |
| 2025-03-31 | `issuing.authorization.request_history.reason`              | A new value, `network_fallback`                           | Yes     |
| 2025-03-31 | `checkout.session.subscription`                             | Filled in only after payment                              | No      |
| 2025-03-31 | `checkout.session.invoice`                                  | Filled in only once the session is complete               | No      |
| 2025-03-31 | `charge.amount_refunded`                                    | No longer counts a partial capture or a cancellation      | No      |
| 2025-03-31 | `charge.refunded`                                           | No longer true for a cancellation                         | No      |
| 2025-03-31 | `person.political_exposure`                                 | Any text becomes a fixed list. The document had it before | No      |
| 2025-09-30 | `subscription_schedule.phases.end_date`                     | Worked out differently                                    | No      |
| 2025-09-30 | `payment_intent.status`                                     | One payment method now passes through `processing`        | No      |
| 2025-09-30 | `review.closed_reason`                                      | Two new values                                            | Yes     |
| 2025-09-30 | `account.requirements.currently_due`                        | More specific names                                       | No      |
| 2025-11-17 | `financial_connections.session.client_secret`               | Can be missing                                            | Yes     |
| 2026-02-25 | `payment_record.payment_method_details.boleto.tax_id`       | Can be null                                               | Yes     |
| 2026-03-25 | `payment_record.payment_method_details.card.last4`          | Can be missing                                            | Yes     |
| 2026-03-25 | `subscription.cancellation_details.reason`                  | A new value for some cancellations                        | Yes     |
| 2026-03-25 | `checkout.session.ui_mode`                                  | Values renamed                                            | Yes     |
| 2026-03-25 | `issuing.token.network_data.visa.card_reference_id`         | Can be null                                               | Yes     |
| 2026-03-25 | `capability.requirements.currently_due`                     | Also lists risk requirements                              | No      |
| 2026-09-30 | `charge.payment_method_details.card.three_d_secure.result`  | A new value, in the document some weeks earlier           | Yes     |
| 2026-09-30 | `radar.payment_evaluation.signals.fraudulent_payment.score` | Null in place of -1                                       | Yes     |
| 2026-09-30 | `account.requirements.disabled_reason`                      | Some rejections say something else, from the same list    | No      |
| 2026-09-30 | `account.settings.sepa_debit_payments.creditor_id`          | Holds a shared ID where it was missing                    | No      |
| 2026-09-30 | `account.requirements.errors`                               | Also covers requirements that are due later               | No      |
| 2026-09-30 | `charge.payment_method_details.card.mandate`                | Filled in even if registration failed                     | Yes     |
| 2026-09-30 | `setup_intent.mandate`                                      | Filled in even if registration failed                     | No      |
| 2026-09-30 | `payment_intent.last_payment_error.decline_code`            | Specific codes in place of `generic_decline`              | No      |

Stripe marks all 14 that were not noticed as breaking, so a client meets them only when it moves to a newer API version.

The documents are `openapi/spec3.json` in [stripe/openapi](https://github.com/stripe/openapi), before and after each release:

| Release    | Before    | After     |
| ---------- | --------- | --------- |
| 2025-03-31 | `5a411d0` | `072fe51` |
| 2025-09-30 | `62fbe07` | `053c4b3` |
| 2025-11-17 | `260f91c` | `8820133` |
| 2026-02-25 | `a402765` | `da3eadb` |
| 2026-03-25 | `da3eadb` | `a54c388` |
| 2026-09-30 | `30d3391` | `bcfd59f` |

## GitHub

From the [breaking changes](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes) in API version
`2026-03-10`, compared with the document for `2022-11-28`. The other entries remove a field, or change something other than
the value of one.

| Field                                           | What changed                                                       | Noticed |
| ----------------------------------------------- | ------------------------------------------------------------------ | ------- |
| `languages`, in the code scanning default setup | Two values replaced by one                                         | Yes     |
| `type`, in the contents of a directory          | A submodule says `submodule`, not `file`. Both documents list both | No      |
