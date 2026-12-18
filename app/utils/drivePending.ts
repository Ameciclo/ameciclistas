export interface DrivePendingItem {
  documentId: string;
  title: string;
  documentType?: string;
  url: string;
  workgroupId?: string;
  destinationFolderId?: string;
  createdBy?: string;
  createdAt: string;
  status: "created" | "moved" | "resolved";
}
