import { Layers } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Invoice review', subtitle: 'Evidence and decision' };

export default function Review() {
  return <Placeholder title="Invoice review" icon={Layers} ticket="U-07" />;
}
