import { Activity } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Live() {
  return (
    <Placeholder
      title="Live run"
      subtitle="Watch a batch reconcile"
      icon={Activity}
      ticket="U-05"
    />
  );
}
