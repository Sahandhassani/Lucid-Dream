// All account and community data belongs to the same-origin beta server.
let sessionGeneration = 0;
export const sessionChanged = () => { sessionGeneration += 1; };

async function request(path, { method = 'GET', body, timeout = 20000, authError = true } = {}) {
  const generation = sessionGeneration;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetch('/api' + path, {
      method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Lucid Dream could not reach its server. Please try again.');
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && authError && generation === sessionGeneration) window.dispatchEvent(new Event('astral-session-expired'));
      const error = new Error(data.error?.message || data.message || (typeof data.error === 'string' && data.error) || 'The request could not be completed.');
      error.status = response.status;
      error.code = data.code;
      throw error;
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError' || err instanceof TypeError) throw new Error('Lucid Dream could not reach its server. Check your connection and try again.');
    throw err;
  } finally { clearTimeout(timer); }
}
const encoded = value => encodeURIComponent(value);
const post = (path, body) => request(path, {method:'POST', body});
export const api = {
  async session() {
    const [health, session] = await Promise.all([request('/health'), request('/auth/me')]);
    return { user:session.user, aiConfigured:health.aiConfigured, registrationOpen:health.registrationOpen };
  },
  feedPage:(scope,cursor) => request('/feed?scope='+encoded(scope)+(cursor?'&cursor='+encoded(cursor):'')),
  async content(depth={explore:1,following:1}) {
    async function readScope(scope){
      let page=await api.feedPage(scope);
      const posts=[...page.posts];
      for(let i=1;i<depth[scope]&&page.nextCursor;i++){
        page=await api.feedPage(scope,page.nextCursor);
        posts.push(...page.posts);
      }
      return {posts,nextCursor:page.nextCursor};
    }
    const [feed, following, journal, saved, people] = await Promise.all([readScope('explore'), readScope('following'), request('/dreams'), request('/saved'), request('/people')]);
    return {feed:feed.posts, following:following.posts, journal:journal.dreams, saved:saved.posts, people:people.people,cursors:{explore:feed.nextCursor,following:following.nextCursor}};
  },
  async login(username, password) {
    return (await request('/auth/login', {method:'POST',body:{username,password},authError:false})).user;
  },
  async register({name,email,username,password,acceptedTerms}) {
    return (await post('/auth/signup', {name,email,username:username.toLowerCase(),password,acceptedTerms})).user;
  },
  async changePassword(currentPassword,newPassword) {
    return (await request('/auth/password', {method:'POST',body:{currentPassword,newPassword},authError:false})).user;
  },
  acceptTerms:() => post('/agreements',{acceptedTerms:true}),
  wallet:() => request('/wallet'),
  testPurchase:requestId => post('/wallet/test-purchase',{requestId}),
  follow:(id,following) => request('/people/'+encoded(id)+'/follow',{method:following?'POST':'DELETE'}),
  block:(id,blocked) => request('/people/'+encoded(id)+'/block',{method:blocked?'PUT':'DELETE'}),
  blocks:async () => (await request('/blocks')).people,
  member:id => request('/people/'+encoded(id)+'/profile'),
  report:(type,id,reason) => post('/'+(type==='dream'?'posts':'people')+'/'+encoded(id)+'/report',{reason}),
  logout:() => post('/auth/logout'),
  updateProfile:patch => request('/profile',{method:'PATCH',body:patch}),
  generateDream:body => request('/generate',{method:'POST',body,timeout:300000}),
  saveDream:dream => post('/dreams',dream),
  updateDream:(id,dream) => request('/dreams/'+encoded(id),{method:'PATCH',body:dream}),
  deleteDream:id => request('/dreams/'+encoded(id),{method:'DELETE'}),
  toggleLike:id => post('/posts/'+encoded(id)+'/like'),
  toggleSave:id => post('/posts/'+encoded(id)+'/save'),
  addComment:(id,text) => post('/posts/'+encoded(id)+'/comments',{text}),
  exportData:() => request('/export'),
  deleteAccount:() => request('/account',{method:'DELETE'}),
  people:async () => (await request('/people')).people,
  inbox:async () => (await request('/inbox')).threads,
  messages:(peerId,before) => request('/messages/'+encoded(peerId)+(before?'?before='+encoded(before):'')),
  send:async (peerId,text,clientId) => (await post('/messages/'+encoded(peerId),{text,clientId})).message,
  read:(peerId,throughId) => post('/messages/'+encoded(peerId)+'/read',{throughId}),
};
