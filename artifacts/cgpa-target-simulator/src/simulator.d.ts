export type Grade = 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D+' | 'D' | 'F';

export type Course = {
  id: string;
  name: string;
  creditHours: number | '';
  gradeEarned: Grade;
};

export type Semester = {
  id: string;
  name: string;
  courses: Course[];
};

export type SimulatorState = {
  semesters: Semester[];
  scenarioCourses: Course[];
  gradeScale: Record<Grade, number>;
  target: {
    targetCgpa: number | '';
    graduationCredits: number | '';
    remainingSemesters: number | '';
  };
};

export function sampleState(): SimulatorState;
export function parseImportedState(value: unknown): SimulatorState;
export function mountSimulator(
  root: HTMLElement,
  account?: {
    accountName?: string;
    accountEmail?: string;
    onSignOut?: () => void | Promise<void>;
    getAccessToken?: () => Promise<string | null>;
    onAccessRevoked?: () => void;
  },
): () => void;
