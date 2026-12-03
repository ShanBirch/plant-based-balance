# Photo and text calorie reference correction

Hypothesis: replacing model-invented nutrient densities with preparation-matched references reduces errors without adding questions or measurements. Variant: `afcd_r3_v1`. Primary QA metric: absolute energy error against a known label at a specified edible quantity. Diagnostics: sourced/estimated item counts and estimated portion count, emitted as aggregate endpoint logs. Guardrails: no dry/cooked or canned/boiled substitution; no invented brand; no forced match; no extra user steps; existing saved-meal macros stay unchanged. Review date: 10 December 2026, using labelled fixtures and any user-reported mismatches (not a new scheduled job).

## Flow

The existing image and optional description identify ingredients and estimate edible grams. Code retrieves up to six compatible AFCD records per ingredient. A second, bounded text pass selects IDs only, or declines. It never receives nutrient columns to interpret. Code verifies the selected ID belongs to that ingredient's shortlist, then scales the reference by grams. Published kJ converts to kcal using 4.184; reference energy is not overwritten by 4/4/9. Photo portions remain estimates and do not acquire high confidence just because density was matched.

Failure, low confidence, unsupported products and mismatched preparations retain explicitly labelled AI estimates. There is no claim that all foods or all brands have verified data. Fallback macros use Australian available carbohydrate (excluding fibre); their approximate energy includes fibre separately. Micronutrients remain the existing model estimates and are not validated by this macro reference pass.

## Sources and maintenance

- FSANZ Australian Food Composition Database, Release 3 (December 2025), 1,588 foods. Download: https://www.foodstandards.gov.au/sites/default/files/2025-12/AFCD%20Release%203%20-%20Nutrient%20profiles.xlsx . Import with `python scripts/import-afcd.py <file>` (openpyxl). The extract embeds source SHA-256, attribution, changes, regional notice, limitation statement and licence link. It retains per-100-g edible energy including fibre, protein, available carbohydrate without sugar alcohols, fat and fibre. Missing data must not be converted to zero during import.
- Edgell regular Four Bean Mix 400 g: https://edgell.com.au/product/edgell-four-bean-mix/11652 . Manufacturer panel checked 3 December 2026: 526 kJ per 100 g; 75 g serving × 3.2 servings = 240 g edible beans per tin. One tin is 301.7 kcal from the published per-100-g energy, rather than applying drained nutrient density to 400 g gross weight.
- Edgell No Added Salt 400 g: https://edgell.com.au/product/four-bean-mix---no-added-salt/11838 . Kept separate: 555 kJ per 100 g, same 75 g × 3.2 serving basis. One tin is 318.4 kcal. This panel must not be substituted for the regular product. Manufacturer pages can lag packaging; a changed label requires a source update, not an unreviewed automatic overwrite.

Do not silently replace this snapshot with crowdsourced search results. To add a product, record its exact variant, source URL, check date, per-100-g panel and edible/package basis; add independent label fixtures. Refresh manufacturer panels when a mismatch is reported and review against new AFCD releases. This release neither lowers all meals by a percentage nor rewrites historical meal logs.

The AFCD extract is adapted data under the FSANZ Data User Licence Agreement (based on CC BY-SA 3.0 Australia): https://www.foodstandards.gov.au/science-data/monitoringnutrients/afcd/datauserlicenceagreement . This applies to the derived data, not the separate application code. Full notices accompany the data module. FSANZ does not endorse Balance.

## Verification

`node tests/nutrition-normalizer.test.mjs` preserves the previous normalizer contract. `node tests/nutrition-grounding.test.mjs` checks the dataset and independent known label/reference fixtures, preparation rejection, fractional/multiple tins, gross versus edible grams, product variants, invalid IDs, duplicate selector indices, invalid weights, uncertain matches and selector outage. Bundle both Edge Function entry points before pushing. Finally exercise the production photo and text endpoints without saving a meal, checking returned source IDs, weights and totals.
