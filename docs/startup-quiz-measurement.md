# Opening quiz measurement

The startup screen now offers five true-or-false questions from Balance Learn. The hypothesis is that an optional quiz makes the existing wait more engaging while preserving a quick route into the app.

- Variant is `startup_true_false_v1`. The event is `app_startup_quiz_finished` on successful startup when the quiz was available.
- Primary metric is the share of those launches with at least one answer.
- Diagnostics are questions answered, correct answers, five-question completion rate and quiz availability in milliseconds.
- Guardrail is zero added score display time on launches with no answers. Quiz-related time before the fade is capped at one second for a newly displayed perfect score and 760 ms for a newly displayed partial score, including the existing 300 ms pause.
- Review the first two weeks on 18 December 2026. Break participation down by the time the quiz was available and review the result display time alongside it.
