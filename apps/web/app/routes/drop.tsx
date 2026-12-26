import { Upload } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Drop zone', subtitle: 'Upload invoices and start a run' };

export default function Drop() {
  return <Placeholder title="Drop zone" icon={Upload} ticket="U-04" />;
}
