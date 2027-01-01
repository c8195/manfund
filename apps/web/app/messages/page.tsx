'use client';

import { ChannelsWorkspace } from '../../components/channels-workspace';
import { useAuth } from '../../lib/auth-context';

export default function MessagesPage() {
  const { account } = useAuth();
  return <ChannelsWorkspace key={account?.accountId ?? 'signed-out'} defaultScope="messages" />;
}
