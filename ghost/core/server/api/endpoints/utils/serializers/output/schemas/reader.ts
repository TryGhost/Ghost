/** Who a response is for: a Content API caller or an Admin API caller. */
export interface Reader {
  api: 'content' | 'admin';
}
