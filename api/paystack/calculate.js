import {
  calculateCgpaMetrics,
  calculateSemesterSummaries,
  CGPA_GRADES,
  getCgpaStatus,
} from "../../lib/cgpa-calculations.js";
import { getUser, hasAccess } from "../../lib/paystack-server.mjs";

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNumericInput(value) {
  return value === "" || value == null || (typeof value === "number" && Number.isFinite(value));
}

function validCourse(course) {
  return isRecord(course)
    && typeof course.name === "string"
    && course.name.length <= 200
    && isNumericInput(course.creditHours)
    && CGPA_GRADES.includes(course.gradeEarned);
}

function normalizePlan(value) {
  if (!isRecord(value) || !Array.isArray(value.semesters) || value.semesters.length > 100
    || !Array.isArray(value.scenarioCourses) || !isRecord(value.target) || !isRecord(value.gradeScale)) {
    return null;
  }
  let courseCount = value.scenarioCourses.length;
  const semesters = [];
  for (const semester of value.semesters) {
    if (!isRecord(semester) || !Array.isArray(semester.courses)) return null;
    courseCount += semester.courses.length;
    if (courseCount > 1000 || !semester.courses.every(validCourse)) return null;
    if (typeof semester.name !== "string" || semester.name.length > 200) return null;
    semesters.push({ id: String(semester.id ?? ""), name: semester.name, courses: semester.courses });
  }
  if (courseCount > 1000 || !value.scenarioCourses.every(validCourse)) return null;
  if (!isNumericInput(value.target.targetCgpa)
    || !isNumericInput(value.target.graduationCredits)
    || !isNumericInput(value.target.remainingSemesters)) return null;
  for (const grade of CGPA_GRADES) {
    if (typeof value.gradeScale[grade] !== "number" || !Number.isFinite(value.gradeScale[grade])) return null;
  }
  return {
    semesters,
    scenarioCourses: value.scenarioCourses,
    gradeScale: value.gradeScale,
    target: {
      targetCgpa: value.target.targetCgpa,
      graduationCredits: value.target.graduationCredits,
      remainingSemesters: value.target.remainingSemesters,
    },
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ error: "Please sign in to calculate your plan." });
    if (!await hasAccess(user.id)) {
      return res.status(403).json({ error: "Active paid access is required to calculate this plan." });
    }
    const plan = normalizePlan(req.body);
    if (!plan) return res.status(400).json({ error: "The plan data is invalid or exceeds the supported size." });

    const metrics = calculateCgpaMetrics(plan);
    const result = {
      ...metrics,
      requiredFutureGpaDisplay: metrics.requiredFutureGpa === Infinity
        ? "∞"
        : metrics.requiredFutureGpa === null ? "—" : String(metrics.requiredFutureGpa),
    };
    return res.status(200).json({
      metrics: result,
      status: getCgpaStatus(metrics),
      semesters: calculateSemesterSummaries(plan.semesters, plan.gradeScale),
    });
  } catch {
    return res.status(503).json({ error: "The calculation service is temporarily unavailable." });
  }
}
