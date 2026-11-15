import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const SME_SYSTEM_INSTRUCTION = `You are an elite Subject Matter Expert (SME) and Author for NEET, JEE, KCET, and EAPCET entrance exams. 
Your task is to analyze questions and output a structured solution bank adhering strictly to the national NEET/JEE standard JSON schema.

SCHEMA SPECIFICATION (MANDATORY FOR EACH QUESTION):
- "question": The exact question stem (excluding the options). Wrap formulas in LaTeX \\( ... \\) or $...$, and use <strong> tags for headers like <strong>Assertion : </strong> or <strong>Reason : </strong> if present.
- "question_images": Array of image URLs (empty array [] if none).
- "option1": Text for option 1 / (A).
- "option1_images": []
- "option2": Text for option 2 / (B).
- "option2_images": []
- "option3": Text for option 3 / (C).
- "option3_images": []
- "option4": Text for option 4 / (D).
- "option4_images": []
- "Answer": Correct option number as string ("1", "2", "3", or "4").
- "Explanation": Complete pedagogical solution with LaTeX formulas and HTML <br> tags between steps.
- "explanation_images": []
- "course": e.g. "NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)"
- "subjectname": "PHYSICS", "CHEMISTRY", "BIOLOGY", or "MATHEMATICS" in uppercase.
- "chapter": NCERT Chapter name in uppercase (e.g. "MOTION IN A PLANE").
- "practice": NCERT Topic / Practice Area in uppercase (e.g. "ADDITION & SUBTRACTION OF VECTORS").
- "subtopic": Specific Subtopic in uppercase (e.g. "TRIANGULAR LAW", "PARALLELOGRAM LAW").
- "medium": Language of the question ("English" or "ગુજરાતી" or other language).
- "difficulty": "Easy", "Medium", or "Hard".
- "category": "Numerical", "Assertion and Reason", "Conceptual", or "Theoretical".
- "question_type": "MCQs".
- "marks": "4".

PROACTIVE LATEX RULES:
- Replace '\\myline' or '\\mc' with '$\\underline{\\hspace{3em}}$'.
- Use '$\\AA$' for Ångström symbol.
- STRICTLY ensure all subscripts and superscripts in math mode use curly braces (e.g. $10^{-4}$, $x_{2}$).
- Wrap chemical formulas in '\\ce{...}'.
- Backslashes in JSON output must be properly escaped.`;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY || '';
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health check endpoint
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});

// Process NEET/JEE Markdown endpoint
const handleProcess = async (req: Request, res: Response) => {
  try {
    const { markdownContent } = req.body;
    if (!markdownContent || typeof markdownContent !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid markdownContent in request body.' });
    }

    // Check if input is already solved JSON
    const trimmed = markdownContent.trim();
    if (trimmed.startsWith('[') || (trimmed.startsWith('{') && trimmed.includes('"question"'))) {
      try {
        const directJson = JSON.parse(trimmed);
        let questionsList: any[] = [];
        let chap = 'NEET/JEE Solutions';
        if (Array.isArray(directJson)) {
          questionsList = directJson;
        } else if (directJson.questions && Array.isArray(directJson.questions)) {
          questionsList = directJson.questions;
          if (directJson.chapterName) chap = directJson.chapterName;
        }

        if (questionsList.length > 0 && questionsList.every((q: any) => q.Explanation || q.explanation)) {
          const normalized = questionsList.map((q: any, idx: number) => {
            const answer = String(q.Answer || q.answerKey || '1');
            const explanation = q.Explanation || q.explanation || '';
            const questionText = q.question || q.originalText || '';
            const opt1 = q.option1 || '';
            const opt2 = q.option2 || '';
            const opt3 = q.option3 || '';
            const opt4 = q.option4 || '';
            const originalText = q.originalText || `${questionText}\n(1) ${opt1}\n(2) ${opt2}\n(3) ${opt3}\n(4) ${opt4}`;

            return {
              id: q.id || String(idx + 1),
              question: questionText,
              question_images: q.question_images || [],
              option1: opt1,
              option1_images: q.option1_images || [],
              option2: opt2,
              option2_images: q.option2_images || [],
              option3: opt3,
              option3_images: q.option3_images || [],
              option4: opt4,
              option4_images: q.option4_images || [],
              Answer: answer,
              answerKey: answer,
              Explanation: explanation,
              explanation: explanation,
              explanation_images: q.explanation_images || [],
              course: q.course || `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
              subjectname: q.subjectname || 'PHYSICS',
              chapter: q.chapter || chap,
              practice: q.practice || q.ncertTopic || '',
              subtopic: q.subtopic || q.ncertTopic || '',
              ncertTopic: q.ncertTopic || q.practice || q.subtopic || '',
              medium: q.medium || 'English',
              difficulty: q.difficulty || 'Medium',
              category: q.category || 'Numerical',
              question_type: q.question_type || 'MCQs',
              marks: q.marks || '4',
              originalText: originalText,
            };
          });

          return res.json({
            chapterName: normalized[0]?.chapter || chap,
            questions: normalized,
          });
        }
      } catch {
        // Proceed with AI processing
      }
    }

    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: 'Gemini API key is not configured on the server. Please check your environment variables in Settings > Secrets.',
      });
    }

    const ai = getGeminiClient();

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this NEET/JEE content and provide full solutions with options in the standard JSON schema.
1. Replace ALL instances of '\\myline' or '\\mc' with '$\\underline{\\quad\\quad}$'.
2. Ensure Ångström symbols are formatted as '$\\AA$'.
3. STRICTLY ensure all LaTeX subscripts use curly braces (e.g., change $10^-4$ to $10^{-4}$).
4. Wrap all chemical symbols in '$\\ce{...}$'.
5. Solution language must match question language.
6. Provide each of option1, option2, option3, option4 separately, and set Answer to "1", "2", "3", or "4".
7. Detail step-by-step logic in Explanation with LaTeX and <br> line breaks.

Content:\n\n${markdownContent}`,
      config: {
        systemInstruction: SME_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            chapterName: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  question_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option1: { type: Type.STRING },
                  option1_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option2: { type: Type.STRING },
                  option2_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option3: { type: Type.STRING },
                  option3_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option4: { type: Type.STRING },
                  option4_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  Answer: { type: Type.STRING },
                  Explanation: { type: Type.STRING },
                  explanation_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  course: { type: Type.STRING },
                  subjectname: { type: Type.STRING },
                  chapter: { type: Type.STRING },
                  practice: { type: Type.STRING },
                  subtopic: { type: Type.STRING },
                  medium: { type: Type.STRING },
                  difficulty: { type: Type.STRING, enum: ['Easy', 'Medium', 'Hard'] },
                  category: { type: Type.STRING },
                  question_type: { type: Type.STRING },
                  marks: { type: Type.STRING },
                },
                required: [
                  'question',
                  'option1',
                  'option2',
                  'option3',
                  'option4',
                  'Answer',
                  'Explanation',
                  'course',
                  'subjectname',
                  'chapter',
                  'practice',
                  'subtopic',
                  'medium',
                  'difficulty',
                  'category',
                  'question_type',
                  'marks',
                ],
              },
            },
          },
          required: ['chapterName', 'questions'],
        },
      },
    });

    const responseText = response.text;
    if (!responseText) {
      return res.status(500).json({ error: 'No response text returned from the Gemini model.' });
    }

    let cleanText = responseText.trim();
    if (cleanText.startsWith('```json')) {
      cleanText = cleanText.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    } else if (cleanText.startsWith('```')) {
      cleanText = cleanText.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }

    const parsed = JSON.parse(cleanText);

    if (Array.isArray(parsed.questions)) {
      parsed.questions = parsed.questions.map((q: any, idx: number) => {
        const answer = String(q.Answer || q.answerKey || '1');
        const explanation = q.Explanation || q.explanation || '';
        const questionText = q.question || q.originalText || '';
        const opt1 = q.option1 || '';
        const opt2 = q.option2 || '';
        const opt3 = q.option3 || '';
        const opt4 = q.option4 || '';
        const originalText = q.originalText || `${questionText}\n(1) ${opt1}\n(2) ${opt2}\n(3) ${opt3}\n(4) ${opt4}`;

        return {
          id: q.id || String(idx + 1),
          question: questionText,
          question_images: q.question_images || [],
          option1: opt1,
          option1_images: q.option1_images || [],
          option2: opt2,
          option2_images: q.option2_images || [],
          option3: opt3,
          option3_images: q.option3_images || [],
          option4: opt4,
          option4_images: q.option4_images || [],
          Answer: answer,
          answerKey: answer,
          Explanation: explanation,
          explanation: explanation,
          explanation_images: q.explanation_images || [],
          course: q.course || `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
          subjectname: q.subjectname || 'PHYSICS',
          chapter: q.chapter || parsed.chapterName || '',
          practice: q.practice || q.ncertTopic || '',
          subtopic: q.subtopic || q.ncertTopic || '',
          ncertTopic: q.ncertTopic || q.practice || q.subtopic || '',
          medium: q.medium || 'English',
          difficulty: q.difficulty || 'Medium',
          category: q.category || 'Numerical',
          question_type: q.question_type || 'MCQs',
          marks: q.marks || '4',
          originalText: originalText,
        };
      });
    }

    return res.json(parsed);
  } catch (error: any) {
    console.error('Error processing NEET/JEE content:', error);
    const message = error?.message || 'Failed to process content.';
    return res.status(500).json({ error: message });
  }
};

app.post('/api/process', handleProcess);
app.post('/api/gemini/process', handleProcess);

// Streaming endpoint
app.post('/api/gemini/stream', async (req: Request, res: Response) => {
  try {
    const { prompt, markdownContent } = req.body;
    const content = prompt || markdownContent;
    if (!content) {
      return res.status(400).json({ error: 'Missing content/prompt in request body.' });
    }

    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: 'Gemini API key is not configured on the server. Please check your environment variables in Settings > Secrets.',
      });
    }

    const ai = getGeminiClient();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const streamResponse = await ai.models.generateContentStream({
      model: 'gemini-4-hydrogen',
      contents: content,
      config: {
        systemInstruction: SME_SYSTEM_INSTRUCTION,
      },
    });

    for await (const chunk of streamResponse) {
      if (chunk.text) {
        res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`);
      }
    }
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error: any) {
    console.error('Error in streaming endpoint:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: error?.message || 'Streaming failed' });
    }
    res.write(`data: ${JSON.stringify({ error: error?.message || 'Streaming error' })}\n\n`);
    res.end();
  }
});

// Vite middleware in dev or static files in production
const isProduction = process.env.NODE_ENV === 'production';

if (!isProduction) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const distPath = path.resolve(__dirname, 'dist');
  app.use(express.static(distPath));
  app.use((_req: Request, res: Response) => {
    res.sendFile(path.resolve(distPath, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});
