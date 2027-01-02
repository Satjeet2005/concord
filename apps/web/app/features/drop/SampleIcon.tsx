import { LoaderCircle, Play } from 'lucide-react';

/** The icon of every "run the sample batch" control: Play, or a spinner once it has been clicked. */
export function SampleIcon({ sampling }: { sampling: boolean }) {
  return sampling ? (
    <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
  ) : (
    <Play aria-hidden="true" className="size-4" />
  );
}
