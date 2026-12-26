import { Layers } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Queue() {
  return (
    <Placeholder
      title="Invoice queue"
      subtitle="Everything in the current batch"
      icon={Layers}
      ticket="U-06"
    />
  );
}
