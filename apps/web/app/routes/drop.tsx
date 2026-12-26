import { Upload } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Drop() {
  return (
    <Placeholder
      title="Drop zone"
      subtitle="Upload invoices and start a run"
      icon={Upload}
      ticket="U-04"
    />
  );
}
