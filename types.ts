export enum Difficulty {
  EASY = 'Easy',
  MEDIUM = 'Medium',
  HARD = 'Hard'
}

export interface NEETJEEStandardQuestion {
  question: string;
  question_images: string[];
  option1: string;
  option1_images: string[];
  option2: string;
  option2_images: string[];
  option3: string;
  option3_images: string[];
  option4: string;
  option4_images: string[];
  Answer: string;
  Explanation: string;
  explanation_images: string[];
  course: string;
  subjectname: string;
  chapter: string;
  practice: string;
  subtopic: string;
  medium: string;
  difficulty: Difficulty | string;
  category: string;
  question_type: string;
  marks: string;

  // Compatibility / convenience fields
  id?: string;
  originalText?: string;
  answerKey?: string;
  explanation?: string;
  ncertTopic?: string;
}

export type QuestionData = NEETJEEStandardQuestion;

export interface ProcessedChapter {
  fileName: string;
  chapterName: string;
  questions: QuestionData[];
}
