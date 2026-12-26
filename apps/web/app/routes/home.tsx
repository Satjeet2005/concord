import { redirect } from 'react-router';

// The invoice queue is the landing screen (DESIGN.md section 6, screen 3).
export function clientLoader() {
  return redirect('/queue');
}

export default function Home() {
  return null;
}
