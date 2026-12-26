import { Layers } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Review() {
  return (
    <Placeholder
      title="Invoice review"
      subtitle="Evidence and decision"
      icon={Layers}
      ticket="U-07"
    />
  );
}
