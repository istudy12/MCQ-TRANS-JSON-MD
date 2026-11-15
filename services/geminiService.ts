import { QuestionData } from '../types';

export const processMarkdownWithGemini = async (
  markdownContent: string
): Promise<{ chapterName: string; questions: QuestionData[] }> => {
  const response = await fetch('/api/process', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ markdownContent }),
  });

  if (!response.ok) {
    let errorMessage = `Server error (${response.status})`;
    try {
      const errorData = await response.json();
      if (errorData?.error) {
        errorMessage = errorData.error;
      }
    } catch {
      // ignore json parse error on non-json body
    }
    throw new Error(errorMessage);
  }

  const result = await response.json();
  if (!result || typeof result !== 'object') {
    throw new Error('Received invalid response from server.');
  }

  return {
    chapterName: result.chapterName || 'NEET/JEE Chapter Analysis',
    questions: Array.isArray(result.questions) ? result.questions : [],
  };
};