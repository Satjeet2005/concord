import { TriangleAlert } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

export default function Issues() {
  return (
    <Placeholder
      title="Issues"
      subtitle="Exceptions that need a person"
      icon={TriangleAlert}
      ticket="U-08"
    />
  );
}
