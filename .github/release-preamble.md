### 💙 Support SparkyFitness

If SparkyFitness has been useful to you & your family, please consider [sponsoring on GitHub](https://github.com/sponsors/CodeWithCJ) or supporting via [Ko-fi](https://ko-fi.com/sparkyapps). Your support helps cover recurring costs such as AI coding tools, development infrastructure, and Apple & Google Developer memberships to keep the project actively maintained.

---

> [!IMPORTANT]
> 💾 **Upgrade Notice:** Always remember to back up your database and environment before upgrading to a new version.
>
> **Meal copying has changed.** Update older mobile apps before upgrading the server. The new web and mobile clients require atomic meal copying, available since server v1.14.0. Upgrade to v1.14.1 or later because v1.14.0 reports its version as 1.13.2. Integrations that copy meals within one diary must switch to `POST /api/v2/meal-copies`. The server now returns 404 for `/copy`, `/copy-yesterday`, `/copy-all` and `/copy-all-yesterday` under `/api/food-entries`. See the [migration examples](https://github.com/CodeWithCJ/SparkyFitness/blob/main/docs/src/developer/api-reference.md#copy-meals-within-one-diary). Family sharing is unchanged.
>
> **Goals API:** Integrations using `/api/user-goals` must switch to `/api/goals` before upgrading. Otherwise authorized requests to the retired prefix return 404 without a redirect. Keep the same method, path suffix, query parameters and request body.
>
> 👍 **Community Prioritization:** Want to see a specific feature or fix in the next release? Add a 👍 reaction to open [Issues](https://github.com/CodeWithCJ/SparkyFitness/issues) to help us prioritize what to build next!

---

## 🚀 Key Highlights

<!-- Add key release highlights here -->

- **Adaptive calorie budgets:** Dynamic Goal and Percentage Earn-Back no longer add activity calories or optional BMR credit to an Adaptive target a second time. Remaining calories may be lower after upgrading because these duplicate credits are removed. Recorded activity remains visible, and Manual targets retain their existing earn-back behavior.
- **Adaptive estimate upgrade:** The revised estimator rebuilds TDEE from saved food and weight logs without carrying over the old estimate. Short or sparse history can immediately produce a formula fallback or a partly blended estimate, changing existing adaptive calorie targets in either direction. The 36 kcal/day TDEE stability limit applies within this estimator version, not to the one-time change between versions.
