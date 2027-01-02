# Better Find my match questions and suggestions

Approved by Eziz on 2027-01-02 (option B).

## Why

Every "not sure what to study" answer combination (6,300) was run through `suggestMajors`. In 54% the
third major tied with the fourth and list order decided; social sciences and architecture came first
in 0.8% each, engineering in 18%. English level changed nothing, "Partial funding" and "No, we can
pay" gave the same results, "Fits your budget" counted unknown living costs as $0, and "More than
$25,000" came back as "Not sure yet".

## Approaches

- A. Fix the scoring only: quickest, but the major suggestions stay thin.
- **B. Activity questions and the scoring fixes: picked.** One more screen, on the not-sure path only.
- C. A full 30-question interest test: more detail, but more students may give up on a phone.

## Design

1. School subjects stay. "Kind of work" becomes 20 everyday activities, two per field, ten on each of
   two screens, each Yes / Maybe / No. A row may be left empty; a screen with no answer is an error.
2. Every field has the same maximum: 6 from activities (its own two count 2, two related ones count
   1; "No" subtracts the same, "Maybe" is 0) and 3 from subjects. Majors that tie are shown as equal
   fits; up to 5 are shown so a tie isn't cut by list order.
3. A low self-rated English level shows a warning when a program publishes an English minimum and the
   student has no test score. It never hides a program or changes its rank.
4. Scholarships count in the ranking, and show as a reason, only when the student wants one
   (or picked it as a priority).
5. "Fits your budget" needs a confirmed living cost; otherwise "Tuition fits, living cost not
   confirmed".
6. "More than $25,000" is remembered. Saved answers from before this change keep working.
7. All text in tk, ru, en, with parent wording. Works without JavaScript.

## Sources and limits

- O*NET Mini Interest Profiler (short work activities): https://www.onetcenter.org/reports/Mini-IP.html
- Its developer license requires a validation study for translated or shortened versions, so none of
  its items are used: https://www.onetcenter.org/license_toolsdev.html
- Majors sit under several interest types (University of Nebraska–Lincoln):
  https://careers.unl.edu/majors-by-holland-code
- The activities, their weights and the English thresholds are our own judgment, not a validated
  test. Never call them one.
