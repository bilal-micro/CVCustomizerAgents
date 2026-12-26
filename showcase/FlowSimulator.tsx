import React, { useCallback, useEffect, useRef, useState } from 'react';

type NodeState = 'idle' | 'processing' | 'success' | 'paused' | 'error';
type ScenarioKey = 'standard' | 'iteration' | 'recovery';

interface SimNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
}

interface SimEdge {
  id: string;
  d: string;
  dashed?: boolean;
}

interface SimMetrics {
  status?: string;
  iteration?: string;
  ats?: string;
  match?: string;
  retries?: string;
  note?: string;
}

interface SimStep {
  label: string;
  tag: string;
  level: 'processing' | 'success' | 'paused' | 'error';
  edge: string;
  color: string;
  nodes: Record<string, NodeState>;
  metrics?: SimMetrics;
  payload: Record<string, unknown>;
}

interface LogEntry {
  id: number;
  time: string;
  tag: string;
  label: string;
  level: SimStep['level'];
  payload: Record<string, unknown>;
}

const STATE_STYLE: Record<NodeState, { stroke: string; fill: string; badge: string; text: string; label: string }> = {
  idle:       { stroke: '#334155', fill: '#0f172a', badge: '#475569', text: '#94a3b8', label: 'IDLE' },
  processing: { stroke: '#22d3ee', fill: '#082636', badge: '#22d3ee', text: '#cffafe', label: 'PROCESSING' },
  success:    { stroke: '#10b981', fill: '#07271e', badge: '#10b981', text: '#d1fae5', label: 'SUCCESS' },
  paused:     { stroke: '#f59e0b', fill: '#2a1d06', badge: '#f59e0b', text: '#fef3c7', label: 'HITL PAUSE' },
  error:      { stroke: '#f43f5e', fill: '#2b0b15', badge: '#f43f5e', text: '#ffe4e6', label: 'RETRY/ERR' },
};

const NODES: SimNode[] = [
  { id: 'spa',   x: 30,  y: 120, w: 170, h: 68, title: 'React 19 SPA',          sub: 'Vite 8 · /cv-ats · 3s Poll' },
  { id: 'nginx', x: 30,  y: 255, w: 170, h: 64, title: 'Nginx Reverse Proxy',   sub: '/cv-ats/api/ → backend:8000' },
  { id: 'api',   x: 245, y: 120, w: 176, h: 72, title: 'Django 6 + DRF API',    sub: 'SimpleJWT · select_for_update' },
  { id: 'db',    x: 245, y: 388, w: 176, h: 72, title: 'SQLite Database',       sub: 'UserProfile · Job · ProcessRun' },
  { id: 'orch',  x: 465, y: 60,  w: 298, h: 56, title: 'OrchestratorAgent',     sub: 'Daemon Thread · Cancel & Restart Guard' },
  { id: 's1',    x: 465, y: 142, w: 142, h: 64, title: '1. KeywordExtractor', sub: 'Priority 1-10 JD JSON' },
  { id: 's2',    x: 621, y: 142, w: 142, h: 64, title: '2. CVMatcher (6x)',   sub: 'fuzzywuzzy + 5 LLM' },
  { id: 's3',    x: 465, y: 242, w: 142, h: 64, title: '3. CVUpdater',        sub: 'Skill Translation Prompt' },
  { id: 's4',    x: 621, y: 242, w: 142, h: 64, title: '4. ATSRater',         sub: 'Strict Rubric · temp=0' },
  { id: 'llm',   x: 798, y: 142, w: 142, h: 72, title: 'OpenRouter API',      sub: 'LLMService · 7-Strategy' },
  { id: 'ext',   x: 798, y: 295, w: 142, h: 72, title: 'External LLM',        sub: 'User HITL LaTeX Edit' },
];

const EDGES: SimEdge[] = [
  { id: 'spa-nginx', d: 'M115 188 L115 255' },
  { id: 'nginx-api', d: 'M200 287 C225 287, 222 156, 245 156' },
  { id: 'api-db',    d: 'M333 192 L333 388' },
  { id: 'api-orch',  d: 'M421 140 C442 140, 440 88, 465 88' },
  { id: 'orch-s1',   d: 'M536 116 L536 142' },
  { id: 's1-s2',     d: 'M607 174 L621 174' },
  { id: 's2-s3',     d: 'M692 206 C692 226, 536 220, 536 242' },
  { id: 's3-ext',    d: 'M536 306 C536 348, 725 348, 798 334', dashed: true },
  { id: 'ext-spa',   d: 'M869 367 C869 485, 80 485, 80 188', dashed: true },
  { id: 's3-s4',     d: 'M607 274 L621 274' },
  { id: 's1-llm',    d: 'M536 142 C536 120, 869 120, 869 142', dashed: true },
  { id: 's2-llm',    d: 'M763 174 L798 174', dashed: true },
  { id: 's4-llm',    d: 'M763 262 C785 262, 778 196, 798 196', dashed: true },
  { id: 'orch-db',   d: 'M465 104 C432 104, 444 424, 421 424', dashed: true },
  { id: 's4-s3',     d: 'M692 306 C692 332, 536 332, 536 306', dashed: true },
];

const SCENARIOS: Record<ScenarioKey, { name: string; buttonLabel: string; steps: SimStep[] }> = {
  standard: {
    name: 'Standard Optimization Flow',
    buttonLabel: 'Run Standard Flow',
    steps: [
      {
        label: 'POST /cv-ats/api/jobs/ — User uploads Job Description & LaTeX CV',
        tag: 'POST /jobs/', level: 'processing', edge: 'spa-nginx', color: '#22d3ee',
        nodes: { spa: 'processing', nginx: 'processing' },
        metrics: { status: 'creating', iteration: '0 / 5', ats: '—', match: '—', retries: '0 / 3' },
        payload: { title: 'Senior Backend Engineer', additional_skills: 'Docker, Redis, pytest', latex_cv: '\\begin{document}...\\end{document}' },
      },
      {
        label: 'Django/DRF validates JWT & atomically persists Job',
        tag: 'AUTH + DB', level: 'success', edge: 'nginx-api', color: '#22d3ee',
        nodes: { nginx: 'success', api: 'processing', db: 'processing' },
        payload: { user: 'demo_user', jwt: 'HS256 Bearer (1h)', job_id: '7a3c9e10-...' },
      },
      {
        label: 'POST /run_process/ — select_for_update() locks user & spawns daemon thread',
        tag: 'LOCK + SPAWN', level: 'processing', edge: 'api-orch', color: '#22d3ee',
        nodes: { api: 'success', db: 'success', orch: 'processing' },
        metrics: { status: 'running', iteration: '0 / 5', note: 'user row locked; 0 stale cancelled' },
        payload: { process_run_id: 'f19b2a44-...', status: 'running', max_retries: 3, max_iterations: 5 },
      },
      {
        label: 'Stage 1: KeywordExtractorAgent extracts prioritized ATS keywords via OpenRouter',
        tag: 'STAGE 1', level: 'processing', edge: 's1-llm', color: '#22d3ee',
        nodes: { orch: 'processing', s1: 'processing', llm: 'processing' },
        payload: { hard_skills: [{ skill: 'Django', priority: 10 }, { skill: 'PostgreSQL', priority: 9 }], keywords: [{ keyword: 'REST API', priority: 9 }] },
      },
      {
        label: 'Stage 2: CVMatcherAgent runs deterministic fuzzywuzzy + 5 LLM sub-agents',
        tag: 'STAGE 2 (6x)', level: 'processing', edge: 's2-llm', color: '#22d3ee',
        nodes: { s1: 'success', s2: 'processing', llm: 'processing' },
        metrics: { match: '62.0%' },
        payload: { match_rate: 62.0, overall_keyword_coverage: 0.64, matched: ['Django', 'REST API'], missing: ['PostgreSQL'], similarity_threshold: 85 },
      },
      {
        label: 'Stage 3: CVUpdaterAgent compiles Skill Translation prompt & pauses HITL',
        tag: 'HITL PAUSE', level: 'paused', edge: 's3-ext', color: '#f59e0b',
        nodes: { s2: 'success', llm: 'success', s3: 'paused', ext: 'paused', db: 'success' },
        metrics: { status: 'awaiting_manual_input', iteration: '1 / 5' },
        payload: { status: 'awaiting_manual_input', stage: 'cv_update', rule: 'Map missing tools to existing architecture; NO fabrication' },
      },
      {
        label: 'User runs prompt in External LLM & submits updated LaTeX via /submit_manual_latex/',
        tag: 'POST /submit_manual_latex/', level: 'paused', edge: 'ext-spa', color: '#f59e0b',
        nodes: { ext: 'success', spa: 'processing', api: 'processing' },
        metrics: { status: 'running' },
        payload: { validation: { begin_doc: true, end_doc: true, balanced_braces: true }, valid: true },
      },
      {
        label: 'Phase 2: Re-match updated LaTeX + Stage 4 ATSRaterAgent scores strictly (temp=0)',
        tag: 'STAGE 4', level: 'processing', edge: 's4-llm', color: '#22d3ee',
        nodes: { spa: 'success', api: 'success', s3: 'success', s2: 'success', s4: 'processing', llm: 'processing' },
        metrics: { match: '84.5%', ats: '86.0' },
        payload: { ats_score: 86, parsing_safety_score: 94, ats_breakdown: { formatting_and_structure: 92, keyword_context_match: 85, action_verbs_and_metrics: 81 } },
      },
      {
        label: 'Gate Passed (ATS 86 >= 80 AND Match 84.5% >= 75%) — Job.latex_cv updated!',
        tag: 'COMPLETED', level: 'success', edge: 'orch-db', color: '#10b981',
        nodes: { orch: 'success', s4: 'success', llm: 'success', db: 'success', spa: 'success' },
        metrics: { status: 'completed', ats: '86.0', match: '84.5%' },
        payload: { meets_criteria: true, reason: 'Meets criteria: ATS >= 80 and Match >= 75', status: 'completed' },
      },
    ],
  },
  iteration: {
    name: 'Concurrent Lock & Multi-Iteration Loop',
    buttonLabel: 'Concurrent Lock & Burst Loop',
    steps: [
      {
        label: 'Burst: User fires Run #2 while Run #1 is active — select_for_update() locks row',
        tag: 'CONCURRENCY LOCK', level: 'error', edge: 'nginx-api', color: '#f43f5e',
        nodes: { spa: 'processing', nginx: 'processing', api: 'error', db: 'processing' },
        metrics: { status: 'cancelling #1', note: '1 stale run auto-cancelled' },
        payload: { lock: 'User.objects.select_for_update()', cancelled_count: 1, new_run: 'run_002' },
      },
      {
        label: 'Run #1 checks DB status and exits cleanly via ProcessCancelledException',
        tag: 'CANCEL GUARD', level: 'paused', edge: 'orch-db', color: '#f59e0b',
        nodes: { api: 'success', db: 'success', orch: 'paused' },
        metrics: { status: 'running', note: 'run_001 exited cleanly' },
        payload: { exception: 'ProcessCancelledException', preserved_status: 'cancelled', active_run: 'run_002' },
      },
      {
        label: 'Run #2 finishes Phase 1 (Extract + 6x Match) and generates Iteration 1 prompt',
        tag: 'ITERATION 1', level: 'processing', edge: 's1-s2', color: '#22d3ee',
        nodes: { orch: 'processing', s1: 'success', s2: 'success', s3: 'paused', llm: 'success' },
        metrics: { status: 'awaiting_manual_input', iteration: '1 / 5', match: '59.0%' },
        payload: { iteration_count: 1, match_rate: 59.0, missing_high_impact: ['Redis', 'Kubernetes'] },
      },
      {
        label: 'Iteration 1 submitted — ATSRaterAgent scores BELOW gate (ATS 71, Match 68)',
        tag: 'GATE MISS', level: 'error', edge: 's4-llm', color: '#f43f5e',
        nodes: { s3: 'success', s4: 'error', llm: 'processing' },
        metrics: { status: 'running', ats: '71.0', match: '68.0%' },
        payload: { ats_score: 71, match_rate: 68.0, meets_criteria: false, weak_points: ['Bullets lack metrics', 'Missing Redis caching context'] },
      },
      {
        label: 'Feedback injected into Iteration 2 prompt — status paused for human refinement',
        tag: 'FEEDBACK LOOP', level: 'paused', edge: 's4-s3', color: '#f59e0b',
        nodes: { s4: 'paused', s3: 'paused', ext: 'paused', db: 'processing' },
        metrics: { status: 'awaiting_manual_input', iteration: '2 / 5' },
        payload: { manual_feedback: 'Inject weak_points + ats_breakdown into ITERATION_PROMPT_TEMPLATE', next_iteration: 2 },
      },
      {
        label: 'Iteration 2 LaTeX submitted & re-evaluated via OpenRouter',
        tag: 'ITERATION 2 EVAL', level: 'processing', edge: 'ext-spa', color: '#22d3ee',
        nodes: { ext: 'success', spa: 'success', s2: 'success', s4: 'processing', llm: 'processing' },
        metrics: { status: 'running', ats: '88.0', match: '82.0%' },
        payload: { ats_score: 88, match_rate: 82.0, parsing_safety_score: 96, recruiter_appeal: 89 },
      },
      {
        label: 'Convergence achieved on Iteration 2 (ATS 88 >= 80, Match 82% >= 75%)',
        tag: 'COMPLETED', level: 'success', edge: 'orch-db', color: '#10b981',
        nodes: { orch: 'success', s3: 'success', s4: 'success', llm: 'success', db: 'success' },
        metrics: { status: 'completed', iteration: '2 / 5', ats: '88.0', match: '82.0%' },
        payload: { status: 'completed', iterations_used: 2, job_latex_updated: true },
      },
    ],
  },
  recovery: {
    name: 'Failure, JSON Repair & Stage Recovery',
    buttonLabel: 'Failure, JSON Repair & Recovery',
    steps: [
      {
        label: 'Stage 1: OpenRouter returns truncated JSON (missing closing braces)',
        tag: 'TRUNCATED JSON', level: 'error', edge: 's1-llm', color: '#f43f5e',
        nodes: { orch: 'processing', s1: 'error', llm: 'error' },
        metrics: { status: 'running', note: 'OpenRouter payload cut off' },
        payload: { raw_tail: '{"hard_skills":[{"skill":"Python","priority":10', open_braces: 2, open_brackets: 1 },
      },
      {
        label: 'LLMService Strategy 6 (_complete_truncated_json) auto-repairs & parses JSON!',
        tag: 'JSON REPAIR S6', level: 'success', edge: 's1-s2', color: '#10b981',
        nodes: { s1: 'success', llm: 'success', s2: 'processing' },
        metrics: { match: '79.0%', note: 'Strategy 6 repaired payload' },
        payload: { strategy: 6, repaired: true, added_closers: '"}]}}', extracted_keywords: 24 },
      },
      {
        label: 'Stages 2 & 3 succeed; user submits manual LaTeX for Stage 4 rating',
        tag: 'PHASE 2 START', level: 'processing', edge: 's3-s4', color: '#22d3ee',
        nodes: { s2: 'success', s3: 'success', s4: 'processing', ext: 'success' },
        metrics: { status: 'running', iteration: '1 / 5', match: '79.0%' },
        payload: { stage: 'ats_rating', status: 'running', preserved_stages: ['keyword_extraction', 'cv_matching', 'cv_update'] },
      },
      {
        label: 'Stage 4: OpenRouter timeout across max_retries=3 — ProcessRun marked failed',
        tag: 'FAILED (3/3)', level: 'error', edge: 's4-llm', color: '#f43f5e',
        nodes: { s4: 'error', llm: 'error', orch: 'error', db: 'error' },
        metrics: { status: 'failed', retries: '3 / 3', note: 'Stages 1-3 preserved in DB' },
        payload: { error: 'requests.ReadTimeout after 3 retries', stage_status: { s1: 'completed', s2: 'completed', s3: 'completed', s4: 'failed' } },
      },
      {
        label: 'User clicks Restart — POST /process-runs/{id}/restart/ triggers recovery',
        tag: 'POST /restart/', level: 'paused', edge: 'nginx-api', color: '#f59e0b',
        nodes: { spa: 'processing', nginx: 'processing', api: 'processing', orch: 'paused', db: 'processing' },
        metrics: { status: 'running', note: 'Resuming from ats_rating only' },
        payload: { restart_from_failure: true, identified_failed_stage: 'ats_rating', skipped_completed_stages: 3 },
      },
      {
        label: 'Stage 4 re-runs cleanly — ATSRaterAgent returns valid strict JSON',
        tag: 'RECOVERED', level: 'success', edge: 's4-llm', color: '#10b981',
        nodes: { s4: 'success', llm: 'success', orch: 'success', db: 'success', spa: 'success' },
        metrics: { status: 'completed', ats: '83.0', match: '79.0%', note: 'Zero wasted LLM calls on S1-S3' },
        payload: { ats_score: 83, match_rate: 79.0, status: 'completed', recovered_without_rerun: ['s1', 's2', 's3'] },
      },
    ],
  },
};

const LEVEL_BORDER: Record<SimStep['level'], string> = {
  processing: 'border-l-cyan-400',
  success: 'border-l-emerald-400',
  paused: 'border-l-amber-400',
  error: 'border-l-rose-400',
};

const LEVEL_TAG: Record<SimStep['level'], string> = {
  processing: 'bg-indigo-500/20 text-indigo-200',
  success: 'bg-emerald-500/20 text-emerald-300',
  paused: 'bg-amber-500/20 text-amber-300',
  error: 'bg-rose-500/20 text-rose-300',
};

const statusColorClass = (status: string): string => {
  if (status === 'completed') return 'bg-emerald-400';
  if (status === 'awaiting_manual_input') return 'bg-amber-400';
  if (status === 'failed' || status.startsWith('cancel')) return 'bg-rose-400';
  if (status === 'running' || status === 'creating') return 'bg-cyan-400';
  return 'bg-slate-500';
};

const INITIAL_METRICS: Required<SimMetrics> = {
  status: 'idle',
  iteration: '0 / 5',
  ats: '—',
  match: '—',
  retries: '0 / 3',
  note: '1 active run per user',
};

export default function FlowSimulator() {
  const [scenario, setScenario] = useState<ScenarioKey>('standard');
  const [stepIndex, setStepIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [nodeStates, setNodeStates] = useState<Record<string, NodeState>>({});
  const [activeEdge, setActiveEdge] = useState<{ id: string; level: SimStep['level']; color: string } | null>(null);
  const [metrics, setMetrics] = useState<Required<SimMetrics>>(INITIAL_METRICS);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [packetPos, setPacketPos] = useState<{ x: number; y: number; color: string } | null>(null);

  const edgeRefs = useRef<Record<string, SVGPathElement | null>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const packetRef = useRef<{ edgeId: string; color: string; elapsed: number; duration: number } | null>(null);
  const logSeqRef = useRef<number>(0);

  const currentScenario = SCENARIOS[scenario];
  const currentStep = stepIndex >= 0 ? currentScenario.steps[stepIndex] : null;
  const progress = currentScenario.steps.length
    ? Math.round(((stepIndex + 1) / currentScenario.steps.length) * 100)
    : 0;

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const reset = useCallback(
    (targetScenario: ScenarioKey = scenario) => {
      stopTimer();
      setIsPlaying(false);
      setScenario(targetScenario);
      setStepIndex(-1);
      setNodeStates({});
      setActiveEdge(null);
      setMetrics(INITIAL_METRICS);
      setLogs([]);
      setPacketPos(null);
      packetRef.current = null;
    },
    [scenario, stopTimer]
  );

  const applyStep = useCallback(
    (idx: number, key: ScenarioKey = scenario) => {
      const step = SCENARIOS[key].steps[idx];
      if (!step) return;

      setStepIndex(idx);
      setNodeStates((prev) => ({ ...prev, ...step.nodes }));
      setActiveEdge({ id: step.edge, level: step.level, color: step.color });
      if (step.metrics) {
        setMetrics((prev) => ({ ...prev, ...step.metrics }));
      }
      logSeqRef.current += 1;
      const entry: LogEntry = {
        id: logSeqRef.current,
        time: new Date().toTimeString().slice(0, 8),
        tag: step.tag,
        label: step.label,
        level: step.level,
        payload: step.payload,
      };
      setLogs((prev) => (idx === 0 ? [entry] : [entry, ...prev]));
      packetRef.current = { edgeId: step.edge, color: step.color, elapsed: 0, duration: 950 / speed };
    },
    [scenario, speed]
  );

  const stepForward = useCallback(() => {
    setIsPlaying(false);
    stopTimer();
    if (stepIndex + 1 < currentScenario.steps.length) {
      applyStep(stepIndex + 1);
    }
  }, [applyStep, currentScenario.steps.length, stepIndex, stopTimer]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      setIsPlaying(false);
      stopTimer();
      return;
    }
    if (stepIndex + 1 >= currentScenario.steps.length) {
      reset(scenario);
      setIsPlaying(true);
      applyStep(0, scenario);
      return;
    }
    setIsPlaying(true);
    if (stepIndex === -1) applyStep(0, scenario);
  }, [applyStep, currentScenario.steps.length, isPlaying, reset, scenario, stepIndex, stopTimer]);

  // Playback scheduler
  useEffect(() => {
    if (!isPlaying) return;
    if (stepIndex + 1 >= currentScenario.steps.length) {
      setIsPlaying(false);
      return;
    }
    timerRef.current = setTimeout(() => {
      applyStep(stepIndex + 1);
    }, 1750 / speed);
    return stopTimer;
  }, [applyStep, currentScenario.steps.length, isPlaying, speed, stepIndex, stopTimer]);

  // Packet animation loop
  useEffect(() => {
    let rafId = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      const pkt = packetRef.current;
      if (pkt) {
        const path = edgeRefs.current[pkt.edgeId];
        if (path) {
          const total = path.getTotalLength();
          if (isPlaying) {
            pkt.elapsed += dt;
            const t = Math.min(1, pkt.elapsed / pkt.duration);
            const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            const pt = path.getPointAtLength(eased * total);
            setPacketPos({ x: pt.x, y: pt.y, color: pkt.color });
            if (t >= 1) packetRef.current = null;
          } else if (pkt.elapsed === 0) {
            const pt = path.getPointAtLength(total * 0.5);
            setPacketPos({ x: pt.x, y: pt.y, color: pkt.color });
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  return (
    <div className="w-full max-w-[1420px] mx-auto rounded-2xl border border-slate-800 bg-[#070b14] text-slate-200 p-4 sm:p-5 space-y-3.5 shadow-2xl">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0d1322]/90 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 text-sm font-extrabold text-slate-950 shadow-lg shadow-indigo-500/30">
            AA
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold tracking-tight text-white">
              ATS Agentic — Architecture Flow Simulator
            </h2>
            <p className="text-xs text-slate-400">
              Django 6 + DRF, OrchestratorAgent, 6-Sub-Agent Matching, HITL LaTeX Loop &amp; OpenRouter BYOK
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-slate-400">
          <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5">/cv-ats/api/*</span>
          <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5">Gate: ATS ≥ 80 &amp; Match ≥ 75</span>
        </div>
      </header>

      {/* Controls */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#0d1322] px-3 py-2.5">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(SCENARIOS) as ScenarioKey[]).map((key) => {
            const active = key === scenario;
            return (
              <button
                key={key}
                type="button"
                onClick={() => reset(key)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-indigo-400 bg-indigo-500/20 text-indigo-100 shadow-sm shadow-indigo-500/30'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-indigo-500 hover:bg-slate-800'
                }`}
              >
                {SCENARIOS[key].buttonLabel}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={togglePlay}
            className="rounded-lg border border-indigo-400 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition"
          >
            {isPlaying ? '⏸ Pause' : '▶ Play'}
          </button>
          <button
            type="button"
            onClick={stepForward}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-indigo-500 transition"
          >
            Step →
          </button>
          <button
            type="button"
            onClick={() => reset(scenario)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-indigo-500 transition"
          >
            ↺ Reset
          </button>
          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value) || 1)}
            aria-label="Playback Speed"
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-200"
          >
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0×</option>
            <option value={1.5}>1.5×</option>
            <option value={2}>2.0×</option>
          </select>
        </div>
      </section>

      {/* Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="rounded-lg border border-slate-800 bg-[#0d1322] px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Process Status</div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-sm font-bold text-slate-100">
            <span className={`h-2 w-2 rounded-full ${statusColorClass(metrics.status)}`} />
            {metrics.status}
          </div>
          <div className="text-[10px] text-slate-400 truncate">{currentScenario.name}</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d1322] px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Iteration</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">{metrics.iteration}</div>
          <div className="text-[10px] text-slate-400">default max_iterations = 5</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d1322] px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">ATS Score</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">{metrics.ats}</div>
          <div className="text-[10px] text-slate-400">target ≥ 80.0 (temp = 0)</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d1322] px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Match Rate</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">{metrics.match}</div>
          <div className="text-[10px] text-slate-400">target ≥ 75.0%</div>
        </div>
        <div className="col-span-2 lg:col-span-1 rounded-lg border border-slate-800 bg-[#0d1322] px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Retries / Lock</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">{metrics.retries}</div>
          <div className="text-[10px] text-slate-400 truncate">{metrics.note}</div>
        </div>
      </section>

      {/* Main Split View */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.85fr)_minmax(320px,1fr)] gap-3.5">
        <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#0d1322] flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/60 px-3.5 py-2 text-[11px] text-slate-400">
            <span><strong className="text-slate-200">System Topology</strong> — live state transitions &amp; packet routing</span>
            <div className="flex flex-wrap gap-2.5">
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-slate-500" />Idle</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-cyan-400" />Processing</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-emerald-400" />Success</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-amber-400" />HITL</span>
              <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-rose-400" />Retry/Err</span>
            </div>
          </div>

          <div
            className="w-full overflow-x-auto p-2"
            style={{
              backgroundImage:
                'linear-gradient(rgba(30,41,59,0.22) 1px, transparent 1px), linear-gradient(90deg, rgba(30,41,59,0.22) 1px, transparent 1px)',
              backgroundSize: '28px 28px',
            }}
          >
            <svg viewBox="0 0 960 500" className="w-full min-w-[760px] h-auto block">
              <defs>
                <filter id="ts-glow" x="-40%" y="-40%" width="180%" height="180%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                {[
                  ['ts-arrow', '#475569'],
                  ['ts-arrow-cyan', '#22d3ee'],
                  ['ts-arrow-green', '#10b981'],
                  ['ts-arrow-amber', '#f59e0b'],
                  ['ts-arrow-rose', '#f43f5e'],
                ].map(([id, fill]) => (
                  <marker key={id} id={id} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill={fill} />
                  </marker>
                ))}
              </defs>

              <text x="115" y="28" fill="#475569" fontSize="10" fontWeight="700" textAnchor="middle" letterSpacing="1.2">CLIENT / EDGE</text>
              <text x="340" y="28" fill="#475569" fontSize="10" fontWeight="700" textAnchor="middle" letterSpacing="1.2">DJANGO / DRF</text>
              <text x="615" y="28" fill="#475569" fontSize="10" fontWeight="700" textAnchor="middle" letterSpacing="1.2">MULTI-AGENT PIPELINE</text>
              <text x="860" y="28" fill="#475569" fontSize="10" fontWeight="700" textAnchor="middle" letterSpacing="1.2">EXTERNAL / LLM</text>

              <rect x="448" y="42" width="332" height="314" rx="14" fill="rgba(99,102,241,0.04)" stroke="#1e293b" strokeDasharray="4 4" />

              {EDGES.map((edge) => {
                const isAct = activeEdge?.id === edge.id;
                const stroke = isAct ? activeEdge.color : '#25324a';
                const marker = !isAct
                  ? 'url(#ts-arrow)'
                  : activeEdge.level === 'error'
                  ? 'url(#ts-arrow-rose)'
                  : activeEdge.level === 'paused'
                  ? 'url(#ts-arrow-amber)'
                  : activeEdge.level === 'success'
                  ? 'url(#ts-arrow-green)'
                  : 'url(#ts-arrow-cyan)';
                return (
                  <path
                    key={edge.id}
                    ref={(el) => { edgeRefs.current[edge.id] = el; }}
                    d={edge.d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isAct ? 2.6 : 2}
                    strokeDasharray={edge.dashed ? '5 5' : undefined}
                    markerEnd={marker}
                    filter={isAct ? 'url(#ts-glow)' : undefined}
                  />
                );
              })}

              {packetPos && (
                <g>
                  <circle cx={packetPos.x} cy={packetPos.y} r="11" fill={packetPos.color} opacity="0.25" />
                  <circle cx={packetPos.x} cy={packetPos.y} r="6" fill={packetPos.color} filter="url(#ts-glow)" />
                </g>
              )}

              {NODES.map((node) => {
                const state = nodeStates[node.id] || 'idle';
                const st = STATE_STYLE[state];
                return (
                  <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                    <rect
                      width={node.w}
                      height={node.h}
                      rx="10"
                      fill={st.fill}
                      stroke={st.stroke}
                      strokeWidth="1.6"
                      filter={state === 'idle' ? undefined : 'url(#ts-glow)'}
                    />
                    <rect x={node.w - 72} y="7" width="64" height="15" rx="7.5" fill={`${st.badge}33`} />
                    <text x={node.w - 40} y="17.5" fill={st.text} fontSize="8.2" fontWeight="700" textAnchor="middle" fontFamily="ui-monospace, monospace">
                      {st.label}
                    </text>
                    <text x="11" y="36" fill="#f1f5f9" fontSize="11.8" fontWeight="700">{node.title}</text>
                    <text x="11" y="52" fill="#94a3b8" fontSize="9.4" fontFamily="ui-monospace, monospace">{node.sub}</text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="h-[3px] w-full bg-slate-800">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.max(0, progress)}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs">
            <span className="text-slate-300">
              {currentStep ? (
                <>
                  <strong className="text-indigo-200">{currentStep.tag}</strong> — {currentStep.label}
                </>
              ) : (
                <>
                  Scenario ready: <strong className="text-indigo-200">{currentScenario.name}</strong>. Click <strong>Play</strong> or <strong>Step →</strong>.
                </>
              )}
            </span>
            <span className="whitespace-nowrap font-mono text-[11px] text-slate-500">
              {stepIndex + 1} / {currentScenario.steps.length}
            </span>
          </div>
        </section>

        <aside className="flex max-h-[620px] flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#0d1322]">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs font-bold">
            <span>Live Event Log &amp; Payloads</span>
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-normal text-slate-400">
              {logs.length} event{logs.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
            {logs.length === 0 ? (
              <div className="px-3 py-10 text-center text-xs text-slate-500">
                No events yet. Press Play to watch packets traverse Nginx, Django/DRF, OrchestratorAgent, SQLite, and OpenRouter.
              </div>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-lg border border-slate-800 border-l-[3px] bg-slate-900/90 p-2.5 text-[11.5px] ${LEVEL_BORDER[entry.level]}`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[10.5px]">
                    <span className={`rounded px-1.5 py-0.5 font-bold ${LEVEL_TAG[entry.level]}`}>{entry.tag}</span>
                    <span className="text-slate-500">{entry.time}</span>
                  </div>
                  <div className="mb-1.5 text-slate-200">{entry.label}</div>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded border border-slate-800 bg-[#060a12] px-2 py-1.5 font-mono text-[10px] text-sky-300">
                    {JSON.stringify(entry.payload, null, 2)}
                  </pre>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
