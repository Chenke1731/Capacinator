import React from 'react';

type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'default';

interface ReportStatusBadgeProps {
  /** 已本地化的显示文本（调用方用 lib/enum-labels 的 helper 生成；这里不再二次映射） */
  status: string;
  variant?: BadgeVariant;
  className?: string;
}

export const ReportStatusBadge: React.FC<ReportStatusBadgeProps> = ({
  status,
  variant = 'default',
  className = ''
}) => (
  <span className={`report-status-badge badge-${variant} ${className}`}>
    {status}
  </span>
);
