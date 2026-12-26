import { ShieldCheck } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Evals() {
  return (
    <Placeholder
      title="Eval scoreboard"
      subtitle="Detection quality by exception code"
      icon={ShieldCheck}
      ticket="U-11"
    />
  );
}
