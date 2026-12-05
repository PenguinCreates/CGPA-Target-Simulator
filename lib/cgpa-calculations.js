export const CGPA_GRADES = Object.freeze(['A', 'B+', 'B', 'C+', 'C', 'D+', 'D', 'F']);

export const CGPA_GRADE_POINTS = Object.freeze({
  A: 4,
  'B+': 3.5,
  B: 3,
  'C+': 2.5,
  C: 2,
  'D+': 1.5,
  D: 1,
  F: 0,
});

function numeric(value, min = 0, max = Infinity) {
  if (value === '' || value == null) return 0;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : 0;
}

function hasFiniteValue(value) {
  return value !== '' && value != null && Number.isFinite(Number(value));
}

function gradePointsFor(gradeScale) {
  return Object.fromEntries(CGPA_GRADES.map((grade) => {
    const points = gradeScale?.[grade];
    return [
      grade,
      Number.isFinite(points) && points >= 0 && points <= 4
        ? points
        : CGPA_GRADE_POINTS[grade],
    ];
  }));
}

function courseTotals(courses = [], gradePoints = CGPA_GRADE_POINTS) {
  let credits = 0;
  let qualityPoints = 0;

  for (const course of courses) {
    const courseCredits = numeric(course.creditHours);
    const points = gradePoints[course.gradeEarned];
    if (courseCredits > 0 && points !== undefined) {
      credits += courseCredits;
      qualityPoints += courseCredits * points;
    }
  }

  return { credits, qualityPoints };
}

export function calculateCgpaMetrics(plan) {
  const gradePoints = gradePointsFor(plan.gradeScale);
  const completed = courseTotals((plan.semesters ?? []).flatMap((term) => term.courses ?? []), gradePoints);
  const scenario = courseTotals(plan.scenarioCourses ?? [], gradePoints);
  const maxGradePoint = Math.max(...Object.values(gradePoints));
  const currentCumulativeGpa = completed.credits > 0
    ? completed.qualityPoints / completed.credits
    : null;
  const projectedCredits = completed.credits + scenario.credits;
  const projectedQualityPoints = completed.qualityPoints + scenario.qualityPoints;
  const predictedCgpa = projectedCredits > 0
    ? projectedQualityPoints / projectedCredits
    : null;
  const targetValue = plan.target?.targetCgpa;
  const graduationValue = plan.target?.graduationCredits;
  const targetValid = hasFiniteValue(targetValue)
    && Number(targetValue) >= 0
    && Number(targetValue) <= 4;
  const graduationCreditsValid = hasFiniteValue(graduationValue)
    && Number(graduationValue) > 0;
  const goal = numeric(targetValue, 0, 4);
  const graduationCredits = numeric(graduationValue, 0, 1000);
  const remainingSemesters = numeric(plan.target?.remainingSemesters, 0, 20);
  const targetTotalQualityPoints = goal * graduationCredits;
  const remainingCreditsToGraduation = graduationCredits - completed.credits;
  const remainingCreditsAfterScenario = graduationCredits - projectedCredits;
  const scenarioExceedsRemainingCredits = graduationCreditsValid
    && remainingCreditsToGraduation >= 0
    && remainingCreditsAfterScenario < 0;
  const scenarioCreditOverage = scenarioExceedsRemainingCredits
    ? -remainingCreditsAfterScenario
    : 0;
  const averageCreditsPerRemainingSemester = remainingSemesters > 0
    && remainingCreditsAfterScenario >= 0
    ? remainingCreditsAfterScenario / remainingSemesters
    : null;
  const requiredFutureGpa = !targetValid || !graduationCreditsValid
    ? null
    : remainingCreditsAfterScenario > 0
      ? (targetTotalQualityPoints - projectedQualityPoints) / remainingCreditsAfterScenario
      : projectedQualityPoints >= targetTotalQualityPoints ? 0 : Infinity;

  return {
    totalCreditsEarned: completed.credits,
    totalQualityPoints: completed.qualityPoints,
    currentCumulativeGpa,
    maxGradePoint,
    scenarioCredits: scenario.credits,
    scenarioQualityPoints: scenario.qualityPoints,
    projectedCredits,
    projectedQualityPoints,
    predictedCgpa,
    goal,
    graduationCredits,
    remainingSemesters,
    targetTotalQualityPoints,
    remainingCreditsToGraduation,
    remainingCreditsAfterScenario,
    scenarioExceedsRemainingCredits,
    scenarioCreditOverage,
    averageCreditsPerRemainingSemester,
    requiredFutureGpa,
    targetValid,
    graduationCreditsValid,
  };
}

export function calculateSemesterSummaries(semesters = [], gradeScale) {
  const points = gradePointsFor(gradeScale);
  let cumulativeCredits = 0;
  let cumulativeQualityPoints = 0;
  return semesters.map((term, index) => {
    const totals = courseTotals(term.courses ?? [], points);
    cumulativeCredits += totals.credits;
    cumulativeQualityPoints += totals.qualityPoints;
    const gpa = totals.credits > 0 ? totals.qualityPoints / totals.credits : 0;
    const cgpa = cumulativeCredits > 0 ? cumulativeQualityPoints / cumulativeCredits : null;
    const name = term.name || `Semester ${index + 1}`;
    return {
      id: term.id,
      name,
      credits: totals.credits,
      gpa,
      cgpa,
      label: `${formatNumber(totals.credits, 1)} completed credits · ${formatNumber(gpa, 2)} GPA`,
      cumulativeLabel: `Cumulative CGPA after ${name}: ${cgpa === null ? 'No graded credits yet' : formatNumber(cgpa, 2)}`,
    };
  });
}

export function summarizeSemester(term, gradeScale) {
  const summary = calculateSemesterSummaries([term], gradeScale)[0];
  return { credits: summary.credits, gpa: summary.gpa, label: summary.label };
}

export function summarizeCumulativeSemesters(semesters, gradeScale) {
  return calculateSemesterSummaries(semesters, gradeScale).map(({ id, name, cgpa, cumulativeLabel }) => ({
    id,
    name,
    cgpa,
    label: cumulativeLabel,
  }));
}

function formatNumber(value, places) {
  return Number.isFinite(value) ? value.toFixed(places) : '—';
}

export function getCgpaStatus(data) {
  const { requiredFutureGpa, remainingCreditsAfterScenario, projectedQualityPoints, targetTotalQualityPoints, maxGradePoint = 4 } = data;
  if (!data.graduationCreditsValid) return { kind: 'warning', label: 'Graduation credits needed', copy: 'Enter the total credit hours required for your degree.' };
  if (data.remainingCreditsToGraduation < 0) return { kind: 'warning', label: 'Credits exceed degree total', copy: 'Your completed credits are higher than the graduation-credit setting. Check that total before using the projection.' };
  if (data.scenarioExceedsRemainingCredits) return { kind: 'warning', label: 'Scenario exceeds remaining credits', copy: 'These hypothetical courses exceed the credits still needed for graduation. Adjust the scenario or degree total.' };
  if (!data.targetValid) return { kind: 'warning', label: 'Target needed', copy: 'Enter a target from 0.00 to 4.00 to see your projection.' };
  if (requiredFutureGpa > maxGradePoint) return { kind: 'unreachable', label: 'Mathematically Impossible', copy: `This target would require more than a ${formatNumber(maxGradePoint, 2)} average in the remaining graduation credits.` };
  if (requiredFutureGpa < 2) return { kind: 'success', label: 'Easily Achievable', copy: 'The remaining average needed is below 2.0. The what-if courses are included in this calculation.' };
  if (data.remainingCreditsAfterScenario === 0 && projectedQualityPoints >= targetTotalQualityPoints) return { kind: 'success', label: 'Goal met at graduation', copy: 'Your completed record and what-if courses meet the target quality points for the graduation-credit total.' };
  if (requiredFutureGpa >= 3.7) return { kind: 'warning', label: 'A focused stretch', copy: 'This is possible on a 4.0 scale, but it calls for a consistently strong average in your remaining credits.' };
  return { kind: 'success', label: 'Within reach', copy: 'This average across your remaining graduation credits would bring you to your goal.' };
}
