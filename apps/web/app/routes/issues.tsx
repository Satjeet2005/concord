import { TriangleAlert } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Issues', subtitle: 'Exceptions that need a person' };

export default function Issues() {
  return <Placeholder title="Issues" icon={TriangleAlert} ticket="U-08" />;
}
