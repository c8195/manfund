import { AdminModerationWorkspace } from '../../../components/admin-moderation/admin-moderation-workspace';
import { ErrorBoundary } from '../../../components/ui';

export default function AdminModerationPage() {
  return (
    <ErrorBoundary>
      <AdminModerationWorkspace />
    </ErrorBoundary>
  );
}
