import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Card, EmptyState } from '../components/common/ui';

export function NotFound() {
  return (
    <Card>
      <EmptyState icon={Compass} title="Page not found" body="This PRIVEX page does not exist. Use the sidebar or global search (Ctrl K) to navigate." action={<Link to="/" className="btn-primary btn-sm">Back to Overview</Link>} />
    </Card>
  );
}
