'use client'
import { MessagesSquare, ChevronLeft } from 'lucide-react';
import { buttonClass } from './OptimizerContext';

// Stores with the impact screen show concierge figures only there, so the analytics page never shows a second,
// differently counted total.
export default function ConciergeImpactLink({ onOpen }) {
  return <section aria-label="אימפקט הקונסיירז׳" data-testid="concierge-impact-link" className="mb-5 flex flex-col gap-4 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
    <div className="min-w-0">
      <div className="flex items-center gap-2"><MessagesSquare className="h-5 w-5 shrink-0 text-indigo-600" /><h2 className="font-semibold text-slate-900">אימפקט הקונסיירז׳</h2></div>
      <p className="mt-2 text-sm leading-6 text-slate-600">מה הלקוחות הקליקו, הוסיפו לעגלה ורכשו אחרי הקונסיירז׳, וכמה כסף נכנס.</p>
    </div>
    <button type="button" onClick={onOpen} className={`${buttonClass} shrink-0`}>לצפייה באימפקט<ChevronLeft className="h-4 w-4" /></button>
  </section>;
}
