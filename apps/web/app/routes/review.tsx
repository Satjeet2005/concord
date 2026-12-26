import { ReviewPage } from '../features/review/ReviewPage';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Invoice review', subtitle: 'Evidence and decision' };

export default function Review() {
  return <ReviewPage />;
}
