import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  FileSearch,
  Inbox,
  Layers,
  ShieldCheck,
  TrendingUp,
  UploadCloud,
} from 'lucide-react';

export type Screen = { path: string; title: string; about: string; icon: LucideIcon };

/**
 * The screens the index lists: exactly the app's own routes that can be opened without a parameter
 * (`app/routes.ts`, minus the landing and the dev gallery). test/landing.test.tsx compares this list
 * with routes.ts, so a route added or removed there fails until this is updated. The invoice review
 * (`/queue/:invoiceId`) takes an id, so it is reached from Queue and Issues, not from here.
 */
export const SCREENS: Screen[] = [
  {
    path: '/drop',
    title: 'Drop',
    about: 'Upload PDFs, or load the sample batch.',
    icon: UploadCloud,
  },
  {
    path: '/live',
    title: 'Live',
    about: 'Watch each document move through the pipeline.',
    icon: Activity,
  },
  {
    path: '/queue',
    title: 'Queue',
    about: 'Every invoice by status; approve the ready ones in bulk.',
    icon: Layers,
  },
  {
    path: '/issues',
    title: 'Issues',
    about: 'Exceptions that need a person, with the evidence.',
    icon: FileSearch,
  },
  {
    path: '/impact',
    title: 'Impact',
    about: 'Touchless rate, amount at risk caught, cost and latency.',
    icon: TrendingUp,
  },
  {
    path: '/evals',
    title: 'Eval scoreboard',
    about: 'Detection quality by exception code, against the gates.',
    icon: ShieldCheck,
  },
];
export const ICON_FALLBACK = Inbox;
