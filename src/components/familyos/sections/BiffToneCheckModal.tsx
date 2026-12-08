import React from 'react';
import { CalmReplyModal } from '@/components/calm-reply/CalmReplyModal';

interface BiffToneCheckModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialText?: string;
  onApplyText?: (text: string) => void;
}

export const BiffToneCheckModal: React.FC<BiffToneCheckModalProps> = ({
  open,
  onOpenChange,
  initialText = '',
  onApplyText,
}) => {
  return (
    <CalmReplyModal
      open={open}
      onOpenChange={onOpenChange}
      initialText={initialText}
      variant="coparent"
      onApplyText={onApplyText}
    />
  );
};

export default BiffToneCheckModal;
