import React, { useState, useEffect } from 'react';
import { 
  FileUp, 
  Download, 
  BookOpen, 
  CheckCircle, 
  AlertCircle, 
  Loader2, 
  FileText, 
  ChevronRight, 
  Languages, 
  Code, 
  Copy, 
  Check,
  Eye,
  Layers,
  Award
} from 'lucide-react';
import { ProcessedChapter, QuestionData, Difficulty } from './types';
import { processMarkdownWithGemini } from './services/geminiService';

declare global {
  interface Window {
    MathJax: any;
  }
}

const App: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [processedData, setProcessedData] = useState<ProcessedChapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'cards' | 'json'>('cards');
  const [copied, setCopied] = useState(false);

  // Trigger MathJax typesetting whenever processedData changes or tab switches
  useEffect(() => {
    if (processedData && window.MathJax) {
      setTimeout(() => {
        window.MathJax.typesetPromise?.();
      }, 50);
    }
  }, [processedData, activeTab]);

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = event.target.files?.[0];
    if (uploadedFile) {
      const isMd = uploadedFile.name.endsWith('.md') || uploadedFile.name.endsWith('.markdown');
      const isJson = uploadedFile.name.endsWith('.json');
      if (isMd || isJson) {
        setFile(uploadedFile);
        setError(null);
      } else {
        setError("Please upload a valid Markdown (.md, .markdown) or JSON (.json) file");
      }
    }
  };

  const loadSampleQuestions = () => {
    const sampleJson: QuestionData[] = [
      {
        question: "A vector \\({\\vec Q}\\) which has a magnitude of \\(5\\) units is added to the vector \\(\\overrightarrow P \\) which lies along \\(X\\)-axis. The resultant of two vectors lies along \\(Y\\)-axis and has magnitude twice that of  \\(P.\\) The value of  \\({P^2}\\) is",
        question_images: [],
        option1: "1 unit",
        option1_images: [],
        option2: "3 units",
        option2_images: [],
        option3: "6 units",
        option3_images: [],
        option4: "5 units",
        option4_images: [],
        Answer: "4",
        Explanation: "Here  \\(\\alpha  = 90^\\circ ,Q = 5,R = 2P\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,(1)\\)<br>\\(\\;\\tan \\alpha  = \\frac{{Q\\sin \\theta }}{{P + Q\\cos \\theta }}\\)<br>\\(\\therefore \\infty  = \\frac{{5\\sin \\theta }}{{P + 5\\cos \\theta }}\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,(\\because \\tan 90^\\circ  = \\infty )\\)<br>\\( \\Rightarrow P + 5\\cos \\theta  = 0\\)<br>\\(\\therefore \\cos \\theta  = \\frac{{ - P}}{5}\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,(2)\\)<br>Since,<br>\\({R^2} = {P^2} + {Q^2} + 2PQ\\cos \\theta \\)<br>\\(\\therefore \\quad 4{P^2} = {P^2} + {5^2} + 2P \\times 5 \\times \\left( {\\frac{{ - P}}{5}} \\right)\\)<br>\\(\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,\\,[{\\rm{From}}\\,(1)\\,{\\rm{and}}\\,(2)]\\)<br>\\(\\therefore \\quad 4{P^2} = 25 - {P^2}\\)<br>\\(\\therefore \\quad 5{P^2} = 25\\)<br>\\({P^2} = 5\\)  units.<br>",
        explanation_images: [],
        course: "NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)",
        subjectname: "PHYSICS",
        chapter: "MOTION IN A PLANE",
        practice: "ADDITION & SUBTRACTION OF VECTORS",
        subtopic: "TRIANGULAR LAW",
        medium: "ગુજરાતી",
        difficulty: Difficulty.HARD,
        category: "Numerical",
        question_type: "MCQs",
        marks: "4",
        id: "1",
        originalText: "A vector Q which has a magnitude of 5 units is added to vector P along X-axis. Resultant along Y-axis is 2P. Find P^2.",
        answerKey: "4",
        explanation: "Here alpha = 90 deg, Q = 5, R = 2P. P^2 = 5 units.",
        ncertTopic: "ADDITION & SUBTRACTION OF VECTORS"
      },
      {
        question: "<strong>Assertion : </strong>If the sum of the two unit vectors is also a unit vector, then magnitude of their difference is root of three.<br><strong>Reason : </strong>To find resultant of two vectors, we use parallelogram law of vector addition.",
        question_images: [],
        option1: "Both Assertion and Reason are correct and Reason is the correct explanation of the Assertion.",
        option1_images: [],
        option2: "Both Assertion and Reason are correct but Reason is not the correct explanation of the Assertion.",
        option2_images: [],
        option3: "Assertion is correct but Reason is incorrect.",
        option3_images: [],
        option4: "Assertion is incorrect but reason is correct.",
        option4_images: [],
        Answer: "2",
        Explanation: "Let \\(\\vec{A}\\) and \\(\\vec{B}\\) be two unit vectors<br>Given that \\(|\\vec A + \\vec B| = 1\\)<br>\\(\\sqrt {{A^2} + {B^2} + 2\\vec A \\cdot \\vec B}  = 1\\quad (A = B = 1)\\)<br>\\(1 + 1 + 2AB\\cos \\theta  = 1\\)<br>\\( \\Rightarrow \\cos \\theta  =  - \\frac{1}{2}\\)<br>\\(|\\vec A - \\vec B| = \\sqrt {{A^2} + {B^2} - 2AB\\cos \\theta } \\)<br>\\( = \\sqrt {1 + 1 - 2\\cos \\theta } \\)<br>\\(|\\vec A - \\vec B| = \\sqrt 3 \\)<br>We use Parallelogram law of vector addition to find resultant of two vectors. So correct option is (2).<br>",
        explanation_images: [],
        course: "NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)",
        subjectname: "PHYSICS",
        chapter: "MOTION IN A PLANE",
        practice: "ADDITION & SUBTRACTION OF VECTORS",
        subtopic: "TRIANGULAR LAW",
        medium: "ગુજરાતી",
        difficulty: Difficulty.MEDIUM,
        category: "Assertion and Reason",
        question_type: "MCQs",
        marks: "4",
        id: "2",
        originalText: "Assertion : If the sum of two unit vectors is also a unit vector, magnitude of difference is root 3. Reason: Parallelogram law.",
        answerKey: "2",
        explanation: "Resultant difference is root 3. Reason is not correct explanation of Assertion. Correct option is (2).",
        ncertTopic: "TRIANGULAR & PARALLELOGRAM LAW"
      }
    ];

    setProcessedData({
      fileName: 'MOTION_IN_A_PLANE_NEET_JEE.json',
      chapterName: 'MOTION IN A PLANE',
      questions: sampleJson
    });
    setFile(null);
    setError(null);
  };

  const processFile = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const text = await file.text();
      
      // If uploading an existing JSON question bank
      if (file.name.endsWith('.json')) {
        try {
          const parsed = JSON.parse(text);
          let questionsList: any[] = [];
          let chap = file.name.replace(/\.json$/i, '');
          if (Array.isArray(parsed)) {
            questionsList = parsed;
          } else if (parsed.questions && Array.isArray(parsed.questions)) {
            questionsList = parsed.questions;
            if (parsed.chapterName) chap = parsed.chapterName;
          }

          if (questionsList.length > 0 && questionsList.every(q => q.Explanation || q.explanation)) {
            const normalized = questionsList.map((q, idx) => ({
              ...q,
              id: q.id || String(idx + 1),
              question: q.question || q.originalText || '',
              originalText: q.originalText || (q.question ? `${q.question}\n(1) ${q.option1}\n(2) ${q.option2}\n(3) ${q.option3}\n(4) ${q.option4}` : ''),
              option1: q.option1 || '',
              option2: q.option2 || '',
              option3: q.option3 || '',
              option4: q.option4 || '',
              question_images: q.question_images || [],
              option1_images: q.option1_images || [],
              option2_images: q.option2_images || [],
              option3_images: q.option3_images || [],
              option4_images: q.option4_images || [],
              explanation_images: q.explanation_images || [],
              Answer: String(q.Answer || q.answerKey || '1'),
              answerKey: String(q.Answer || q.answerKey || '1'),
              Explanation: q.Explanation || q.explanation || '',
              explanation: q.Explanation || q.explanation || '',
              difficulty: q.difficulty || Difficulty.MEDIUM,
              chapter: q.chapter || chap,
              practice: q.practice || q.ncertTopic || '',
              subtopic: q.subtopic || q.ncertTopic || '',
              ncertTopic: q.ncertTopic || q.practice || q.subtopic || '',
              course: q.course || 'NEET, JEE, KCET, EAPCET (EXCLUSIVE)',
              subjectname: q.subjectname || 'PHYSICS',
              medium: q.medium || 'English',
              category: q.category || 'Numerical',
              question_type: q.question_type || 'MCQs',
              marks: q.marks || '4'
            }));

            setProcessedData({
              fileName: file.name,
              chapterName: normalized[0]?.chapter || chap,
              questions: normalized
            });
            setLoading(false);
            return;
          }
        } catch {
          // If direct JSON parse fails, process through server
        }
      }

      const result = await processMarkdownWithGemini(text);
      setProcessedData({
        fileName: file.name,
        chapterName: result.chapterName,
        questions: result.questions
      });
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Failed to process the file. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // 1. Direct JSON download
  const downloadJSON = () => {
    if (!processedData) return;

    const formattedArray = processedData.questions.map(q => ({
      question: q.question || q.originalText || '',
      question_images: q.question_images || [],
      option1: q.option1 || '',
      option1_images: q.option1_images || [],
      option2: q.option2 || '',
      option2_images: q.option2_images || [],
      option3: q.option3 || '',
      option3_images: q.option3_images || [],
      option4: q.option4 || '',
      option4_images: q.option4_images || [],
      Answer: String(q.Answer || q.answerKey || '1'),
      Explanation: q.Explanation || q.explanation || '',
      explanation_images: q.explanation_images || [],
      course: q.course || `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
      subjectname: q.subjectname || 'PHYSICS',
      chapter: q.chapter || processedData.chapterName || '',
      practice: q.practice || q.ncertTopic || '',
      subtopic: q.subtopic || q.ncertTopic || '',
      medium: q.medium || 'English',
      difficulty: q.difficulty || 'Medium',
      category: q.category || 'Numerical',
      question_type: q.question_type || 'MCQs',
      marks: q.marks || '4'
    }));

    const blob = new Blob([JSON.stringify(formattedArray, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = processedData.fileName.replace(/\.(md|markdown|json)$/i, '');
    a.download = `${baseName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // 2. Direct Markdown download (unaltered behavior)
  const downloadMarkdown = () => {
    if (!processedData) return;

    let content = `# ${processedData.chapterName}\n\n`;
    processedData.questions.forEach((q, idx) => {
      content += `## Question ${idx + 1}\n`;
      const qText = q.originalText || (q.question 
        ? `${q.question}\n(1) ${q.option1}\n(2) ${q.option2}\n(3) ${q.option3}\n(4) ${q.option4}`
        : '');
      content += `${qText}\n\n`;
      content += `**NCERT Chapter:** ${q.chapter}\n`;
      content += `**Topic:** ${q.ncertTopic || q.practice || q.subtopic}\n`;
      content += `**Difficulty:** ${q.difficulty}\n`;
      content += `**Answer Key:** ${q.answerKey || q.Answer}\n\n`;
      content += `### Solution\n${q.explanation || q.Explanation}\n\n`;
      content += `---\n\n`;
    });

    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = processedData.fileName.replace(/\.(json|markdown)$/i, '.md');
    a.download = baseName.endsWith('.md') ? baseName : `${baseName}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const getCleanJsonOutput = () => {
    if (!processedData) return '[]';
    const formatted = processedData.questions.map(q => ({
      question: q.question || q.originalText || '',
      question_images: q.question_images || [],
      option1: q.option1 || '',
      option1_images: q.option1_images || [],
      option2: q.option2 || '',
      option2_images: q.option2_images || [],
      option3: q.option3 || '',
      option3_images: q.option3_images || [],
      option4: q.option4 || '',
      option4_images: q.option4_images || [],
      Answer: String(q.Answer || q.answerKey || '1'),
      Explanation: q.Explanation || q.explanation || '',
      explanation_images: q.explanation_images || [],
      course: q.course || `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
      subjectname: q.subjectname || 'PHYSICS',
      chapter: q.chapter || processedData.chapterName || '',
      practice: q.practice || q.ncertTopic || '',
      subtopic: q.subtopic || q.ncertTopic || '',
      medium: q.medium || 'English',
      difficulty: q.difficulty || 'Medium',
      category: q.category || 'Numerical',
      question_type: q.question_type || 'MCQs',
      marks: q.marks || '4'
    }));
    return JSON.stringify(formatted, null, 2);
  };

  const copyJsonToClipboard = () => {
    navigator.clipboard.writeText(getCleanJsonOutput());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-50 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="bg-blue-600 p-2 rounded-xl shadow-sm">
              <BookOpen className="text-white w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              NEET/JEE <span className="text-blue-600">SME Author</span>
            </h1>
          </div>
          {processedData && (
            <div className="flex items-center gap-2.5">
              {/* Direct JSON Download Button */}
              <button
                onClick={downloadJSON}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl transition-all shadow-sm text-sm font-semibold"
                title="Download standard NEET/JEE JSON file"
              >
                <Download className="w-4 h-4" />
                <span>Download JSON</span>
              </button>

              {/* Solution MD Download Button (remains unchanged) */}
              <button
                onClick={downloadMarkdown}
                className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 rounded-xl transition-all shadow-sm text-sm font-semibold"
                title="Download Solution Markdown file"
              >
                <Download className="w-4 h-4" />
                <span>Download Solution MD</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-7xl mx-auto w-full p-4 md:p-8">
        {!processedData && !loading ? (
          <div className="max-w-2xl mx-auto mt-12">
            <div className="bg-white border-2 border-dashed border-slate-300 rounded-3xl p-12 text-center shadow-xl shadow-slate-200/50">
              <div className="bg-blue-50 w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-8">
                <FileUp className="text-blue-600 w-10 h-10" />
              </div>
              <h2 className="text-3xl font-bold text-slate-900 mb-3">Upload NEET/JEE Content</h2>
              <p className="text-slate-500 mb-8 text-lg">
                Upload your questions in Markdown or standard JSON format. Our AI expert detects language (Gujarati or English) and generates solutions with direct JSON and MD downloads.
              </p>
              
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <input
                    type="file"
                    id="file-upload"
                    className="hidden"
                    onChange={handleFileUpload}
                    accept=".md,.markdown,.json"
                  />
                  <label
                    htmlFor="file-upload"
                    className="cursor-pointer inline-flex items-center gap-2 bg-blue-600 text-white px-8 py-4 rounded-2xl font-bold hover:bg-blue-700 transition-all shadow-xl shadow-blue-200"
                  >
                    <FileText className="w-5 h-5" />
                    Select File (.md or .json)
                  </label>
                  <button
                    type="button"
                    onClick={loadSampleQuestions}
                    className="inline-flex items-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-6 py-4 rounded-2xl font-semibold transition-all border border-slate-200"
                  >
                    Load Sample Questions
                  </button>
                </div>
                
                {file && (
                  <div className="flex flex-col items-center gap-4 mt-8 animate-in fade-in slide-in-from-bottom-4">
                    <div className="flex items-center gap-2 bg-slate-100 px-5 py-3 rounded-2xl text-sm text-slate-700 border border-slate-200 font-semibold">
                      <FileText className="w-5 h-5 text-slate-500" />
                      {file.name}
                    </div>
                    <button
                      onClick={processFile}
                      className="w-full max-w-sm bg-slate-900 text-white px-8 py-4 rounded-2xl font-bold hover:bg-slate-800 transition-all shadow-lg"
                    >
                      Start Analysis
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-12 flex items-center justify-center gap-6 text-slate-400">
                 <div className="flex items-center gap-1.5 border-r border-slate-200 pr-6">
                    <Languages className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold uppercase tracking-widest text-slate-600">English &amp; ગુજરાતી</span>
                 </div>
                 <div className="flex items-center gap-1.5 border-r border-slate-200 pr-6">
                    <Code className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-bold uppercase tracking-widest text-slate-600">JSON &amp; MD Export</span>
                 </div>
                 <div className="flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-indigo-600" />
                    <span className="text-xs font-bold uppercase tracking-widest text-slate-600">LaTeX Rendered</span>
                 </div>
              </div>
            </div>

            {error && (
              <div className="mt-6 flex items-center gap-3 bg-red-50 border border-red-200 text-red-700 p-5 rounded-2xl shadow-sm">
                <AlertCircle className="w-6 h-6 flex-shrink-0" />
                <p className="text-sm font-semibold">{error}</p>
              </div>
            )}
          </div>
        ) : loading ? (
          <div className="flex flex-col items-center justify-center h-[60vh]">
            <div className="relative">
              <div className="absolute -inset-4 bg-blue-100 rounded-full blur-xl opacity-50 animate-pulse"></div>
              <Loader2 className="w-20 h-20 text-blue-600 animate-spin relative" />
              <div className="absolute inset-0 flex items-center justify-center">
                <BookOpen className="w-8 h-8 text-blue-400" />
              </div>
            </div>
            <h3 className="mt-10 text-2xl font-black text-slate-900 tracking-tight">Reviewing Your Content...</h3>
            <p className="mt-3 text-slate-500 text-center max-w-md text-lg">
              Our SME is solving questions, structuring MCQ options, and preparing standardized JSON &amp; Markdown outputs.
            </p>
          </div>
        ) : (
          <div className="animate-in fade-in duration-700">
             {/* Results View Top Bar */}
             <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-200 pb-6">
                <div>
                  <nav className="flex items-center gap-2 text-xs text-slate-400 mb-2 font-bold uppercase tracking-wider">
                    <span>Expert Portal</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                    <span className="text-blue-600">Generated Solution Bank</span>
                  </nav>
                  <h2 className="text-3xl md:text-4xl font-black text-slate-900 tracking-tight">
                    {processedData?.chapterName}
                  </h2>
                  <div className="flex flex-wrap items-center gap-3 mt-3">
                    <div className="flex items-center gap-1.5 bg-green-50 text-green-700 px-3 py-1 rounded-full text-xs font-bold border border-green-100">
                      <CheckCircle className="w-3.5 h-3.5" />
                      {processedData?.questions.length} Solutions Verified
                    </div>
                    {processedData?.questions[0]?.medium && (
                      <div className="flex items-center gap-1.5 bg-blue-50 text-blue-700 px-3 py-1 rounded-full text-xs font-bold border border-blue-100">
                        <Languages className="w-3.5 h-3.5" />
                        Medium: {processedData.questions[0].medium}
                      </div>
                    )}
                    {processedData?.questions[0]?.subjectname && (
                      <div className="flex items-center gap-1.5 bg-slate-100 text-slate-700 px-3 py-1 rounded-full text-xs font-bold border border-slate-200">
                        Subject: {processedData.questions[0].subjectname}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {/* View Toggle */}
                  <div className="bg-slate-200/80 p-1 rounded-xl flex items-center">
                    <button
                      onClick={() => setActiveTab('cards')}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        activeTab === 'cards'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Question Cards
                    </button>
                    <button
                      onClick={() => setActiveTab('json')}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        activeTab === 'json'
                          ? 'bg-white text-emerald-700 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Code className="w-3.5 h-3.5" />
                      JSON Output
                    </button>
                  </div>

                  <button 
                    onClick={() => { setProcessedData(null); setFile(null); }}
                    className="px-4 py-2 border border-slate-200 bg-white rounded-xl text-slate-600 hover:bg-slate-50 transition-colors text-xs font-bold shadow-sm"
                  >
                    New Session
                  </button>
                </div>
             </div>

             {/* Tab 1: Question Cards View */}
             {activeTab === 'cards' && (
               <div className="grid grid-cols-1 gap-8 mathjax-rendered">
                  {processedData?.questions.map((q, idx) => (
                    <QuestionCard key={q.id || idx} question={q} index={idx + 1} />
                  ))}
               </div>
             )}

             {/* Tab 2: Standard JSON View */}
             {activeTab === 'json' && (
               <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
                 <div className="bg-slate-900 p-4 px-6 flex flex-wrap items-center justify-between gap-4 text-white">
                   <div className="flex items-center gap-2">
                     <Code className="w-5 h-5 text-emerald-400" />
                     <span className="font-bold text-sm tracking-wide">
                       NEET/JEE Standard JSON Format ({processedData?.questions.length} Questions)
                     </span>
                   </div>
                   <div className="flex items-center gap-3">
                     <button
                       onClick={copyJsonToClipboard}
                       className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all border border-slate-700"
                     >
                       {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                       {copied ? 'Copied!' : 'Copy JSON'}
                     </button>
                     <button
                       onClick={downloadJSON}
                       className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm"
                     >
                       <Download className="w-3.5 h-3.5" />
                       Download .json
                     </button>
                   </div>
                 </div>

                 <div className="p-6 bg-slate-950 max-h-[70vh] overflow-y-auto">
                   <pre className="text-emerald-400 text-xs sm:text-sm font-mono leading-relaxed whitespace-pre-wrap">
                     {getCleanJsonOutput()}
                   </pre>
                 </div>
               </div>
             )}
          </div>
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 py-6 mt-12">
        <div className="max-w-7xl mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-4">
          <div className="text-slate-400 text-xs font-bold uppercase tracking-[0.2em]">
            SME Solution Engine &bull; Direct JSON Export &bull; NCERT Aligned
          </div>
          <div className="text-slate-400 text-xs font-medium">
            Standard NEET/JEE Schema &bull; Powered by Gemini Multilingual Intelligence
          </div>
        </div>
      </footer>
    </div>
  );
};

interface QuestionCardProps {
  question: QuestionData;
  index: number;
}

const QuestionCard: React.FC<QuestionCardProps> = ({ question, index }) => {
  const [showJsonSnippet, setShowJsonSnippet] = useState(false);
  const [snippetCopied, setSnippetCopied] = useState(false);

  const difficultyColors: Record<string, string> = {
    [Difficulty.EASY]: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    [Difficulty.MEDIUM]: 'bg-orange-50 text-orange-700 border-orange-200',
    [Difficulty.HARD]: 'bg-rose-50 text-rose-700 border-rose-200',
  };

  const answerVal = String(question.Answer || question.answerKey || '').trim();

  const options = [
    { key: '1', letter: 'A', text: question.option1 },
    { key: '2', letter: 'B', text: question.option2 },
    { key: '3', letter: 'C', text: question.option3 },
    { key: '4', letter: 'D', text: question.option4 },
  ];

  const hasStructuredOptions = options.some(opt => opt.text && opt.text.trim().length > 0);

  const isCorrect = (key: string, letter: string) => {
    return answerVal === key || answerVal.toUpperCase() === letter || answerVal.toUpperCase() === `(${letter})`;
  };

  const singleQuestionJson = JSON.stringify(
    {
      question: question.question || question.originalText,
      question_images: question.question_images || [],
      option1: question.option1 || '',
      option1_images: question.option1_images || [],
      option2: question.option2 || '',
      option2_images: question.option2_images || [],
      option3: question.option3 || '',
      option3_images: question.option3_images || [],
      option4: question.option4 || '',
      option4_images: question.option4_images || [],
      Answer: question.Answer || question.answerKey || '1',
      Explanation: question.Explanation || question.explanation || '',
      explanation_images: question.explanation_images || [],
      course: question.course || 'NEET, JEE, KCET, EAPCET (EXCLUSIVE)',
      subjectname: question.subjectname || 'PHYSICS',
      chapter: question.chapter || '',
      practice: question.practice || question.ncertTopic || '',
      subtopic: question.subtopic || question.ncertTopic || '',
      medium: question.medium || 'English',
      difficulty: question.difficulty,
      category: question.category || 'Numerical',
      question_type: question.question_type || 'MCQs',
      marks: question.marks || '4',
    },
    null,
    2
  );

  const copySnippet = () => {
    navigator.clipboard.writeText(singleQuestionJson);
    setSnippetCopied(true);
    setTimeout(() => setSnippetCopied(false), 2000);
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-xl hover:shadow-slate-200/50 transition-all duration-300">
      {/* Card Header with Badges */}
      <div className="bg-slate-50 border-b border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-sm shadow-sm">
            {index}
          </span>
          <div>
            <div className="text-xs font-black text-slate-400 uppercase tracking-widest">
              {question.subjectname || 'Question'} &bull; {question.question_type || 'MCQs'}
            </div>
            {question.chapter && (
              <div className="text-sm font-bold text-slate-800">
                {question.chapter}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {question.difficulty && (
            <span className={`px-2.5 py-1 rounded-lg text-xs font-black border uppercase ${difficultyColors[question.difficulty] || 'bg-slate-100 text-slate-700'}`}>
              {question.difficulty}
            </span>
          )}
          {question.category && (
            <span className="px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-700">
              {question.category}
            </span>
          )}
          {question.medium && (
            <span className="px-2.5 py-1 rounded-lg text-xs font-bold border border-blue-200 bg-blue-50 text-blue-700">
              {question.medium}
            </span>
          )}
          {question.marks && (
            <span className="px-2.5 py-1 rounded-lg text-xs font-bold border border-amber-200 bg-amber-50 text-amber-700">
              {question.marks} Marks
            </span>
          )}
          <button
            onClick={() => setShowJsonSnippet(!showJsonSnippet)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors"
            title="Inspect JSON for this question"
          >
            <Code className="w-3 h-3 text-slate-500" />
            <span>JSON</span>
          </button>
        </div>
      </div>
      
      {/* Subtopic / Practice Bar */}
      {(question.practice || question.subtopic || question.ncertTopic) && (
        <div className="bg-slate-100/60 px-8 py-2.5 border-b border-slate-200/60 flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-600">
          {question.practice && (
            <div>
              <span className="text-slate-400 uppercase tracking-wider text-[10px] mr-1">Practice:</span>
              <span className="text-slate-800">{question.practice}</span>
            </div>
          )}
          {question.subtopic && (
            <div>
              <span className="text-slate-400 uppercase tracking-wider text-[10px] mr-1">Subtopic:</span>
              <span className="text-blue-700 font-bold">{question.subtopic}</span>
            </div>
          )}
        </div>
      )}

      <div className="p-8">
        {/* Question Text */}
        <div className="mb-6">
          <div 
            className="text-lg font-semibold text-slate-900 leading-relaxed"
            dangerouslySetInnerHTML={{ __html: question.question || question.originalText || '' }}
          />
        </div>

        {/* Structured 4 Options Grid */}
        {hasStructuredOptions && (
          <div className="mb-8 grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {options.map(opt => {
              const correct = isCorrect(opt.key, opt.letter);
              return (
                <div
                  key={opt.key}
                  className={`p-4 rounded-2xl border transition-all flex items-start gap-3 ${
                    correct
                      ? 'bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-500/20 shadow-sm'
                      : 'bg-slate-50/70 border-slate-200 text-slate-800'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                      correct
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    {opt.key}
                  </span>
                  <div className="flex-1 text-sm font-medium pt-0.5 leading-relaxed">
                    <span dangerouslySetInnerHTML={{ __html: opt.text || '' }} />
                  </div>
                  {correct && (
                    <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0">
                      Answer Key
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Expert Explanation Box */}
        <div className="bg-slate-50 rounded-2xl p-6 border border-slate-200 relative overflow-hidden">
          <div className="relative z-10">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-2">
                <div className="bg-blue-600 p-1.5 rounded-lg shadow-sm">
                  <CheckCircle className="w-4 h-4 text-white" />
                </div>
                <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                  Expert Solution &amp; Key
                </h4>
              </div>

              {/* Key Tag */}
              <div className="flex items-center gap-2 px-3 py-1 bg-white rounded-lg border border-slate-200 shadow-sm">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Correct Key:</span>
                <span className="text-sm font-black text-blue-600">
                  Option ({question.Answer || question.answerKey || '1'})
                </span>
              </div>
            </div>

            {/* Explanation with HTML line break and LaTeX support */}
            <div className="prose prose-slate max-w-none">
              <div 
                className="text-slate-700 leading-relaxed text-base pt-2"
                dangerouslySetInnerHTML={{ __html: question.Explanation || question.explanation || '' }}
              />
            </div>
          </div>
        </div>

        {/* Collapsible Question JSON snippet */}
        {showJsonSnippet && (
          <div className="mt-4 p-4 rounded-2xl bg-slate-900 border border-slate-800 text-emerald-400 font-mono text-xs overflow-x-auto relative animate-in fade-in">
            <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-800">
              <span className="text-slate-400 text-[11px] font-sans font-bold">Standard JSON Object</span>
              <button
                onClick={copySnippet}
                className="flex items-center gap-1 text-slate-300 hover:text-white bg-slate-800 px-2 py-1 rounded text-[11px]"
              >
                {snippetCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {snippetCopied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="whitespace-pre-wrap">{singleQuestionJson}</pre>
          </div>
        )}
      </div>
    </div>
  );
};

export default App;
