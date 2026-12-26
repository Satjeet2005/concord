import { Layers } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Invoice queue', subtitle: 'Everything in the current batch' };

export default function Queue() {
  return <Placeholder title="Invoice queue" icon={Layers} ticket="U-06" />;
}
