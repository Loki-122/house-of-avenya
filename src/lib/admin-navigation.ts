export type AdminNavigationClassification = {
  isDocumentRequest: boolean;
  condition:
    | 'document_destination'
    | 'rsc_header'
    | 'server_action_header'
    | 'router_state_header'
    | 'router_prefetch_header'
    | 'router_segment_prefetch_header'
    | 'rsc_accept_header'
    | 'rsc_query_parameter'
    | 'navigation_mode'
    | 'html_document_accept'
    | 'non_document_request';
};

export function classifyAdminNavigation(
  headers: Pick<Headers, 'get' | 'has'>,
  url?: URL,
): AdminNavigationClassification {
  const accept = headers.get('accept') ?? '';

  if (headers.get('sec-fetch-dest') === 'document') {
    return { isDocumentRequest: true, condition: 'document_destination' };
  }
  if (headers.get('rsc') === '1') {
    return { isDocumentRequest: false, condition: 'rsc_header' };
  }
  if (headers.has('next-action')) {
    return { isDocumentRequest: false, condition: 'server_action_header' };
  }
  if (headers.has('next-router-state-tree')) {
    return { isDocumentRequest: false, condition: 'router_state_header' };
  }
  if (headers.has('next-router-prefetch')) {
    return { isDocumentRequest: false, condition: 'router_prefetch_header' };
  }
  if (headers.has('next-router-segment-prefetch')) {
    return {
      isDocumentRequest: false,
      condition: 'router_segment_prefetch_header',
    };
  }
  if (accept.includes('text/x-component')) {
    return { isDocumentRequest: false, condition: 'rsc_accept_header' };
  }
  if (url?.searchParams.has('_rsc')) {
    return { isDocumentRequest: false, condition: 'rsc_query_parameter' };
  }
  if (headers.get('sec-fetch-mode') === 'navigate') {
    return { isDocumentRequest: true, condition: 'navigation_mode' };
  }
  if (accept.includes('text/html')) {
    return { isDocumentRequest: true, condition: 'html_document_accept' };
  }

  return {
    isDocumentRequest: false,
    condition: 'non_document_request',
  };
}

export function requiresFreshAdminLogin(
  headers: Pick<Headers, 'get' | 'has'>,
  hasAdminCookie: boolean,
  url?: URL,
): boolean {
  const classification = classifyAdminNavigation(headers, url);

  // Full document requests are allowed through to the server-side
  // requireAdmin() guard, which performs the authoritative signed-session
  // and role verification. Redirecting them here unconditionally rejects
  // sessions that are valid, so only non-document requests are gated by
  // cookie presence at the edge.
  if (classification.isDocumentRequest) {
    return false;
  }

  return !hasAdminCookie;
}
