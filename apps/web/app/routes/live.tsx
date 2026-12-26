import { Activity } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Live run', subtitle: 'Watch a batch reconcile' };

export default function Live() {
  return <Placeholder title="Live run" icon={Activity} ticket="U-05" />;
}
