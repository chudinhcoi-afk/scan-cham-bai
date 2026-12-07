// Mỗi lúc chỉ chấm tự động một việc (một bài hoặc cả lớp): tránh hai luồng cùng ghi một bài.
// running: { projectId?, sessionId?, controller }
export const lock = { running: null };
