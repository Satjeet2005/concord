import { ToastProvider } from '../components/ui/Toast';
import { Gallery } from '../features/gallery/Gallery';

export default function DevComponents() {
  return (
    <ToastProvider>
      <Gallery />
    </ToastProvider>
  );
}
