import { createClient } from "@supabase/supabase-js";

const url = import.meta.env?.VITE_SUPABASE_URL;
const publishableKey = import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY;

// Lu avant createClient, qui efface le jeton de l’URL en le traitant.
export const passwordRecoveryRequested = typeof window !== "undefined" && (new URLSearchParams(window.location.search).has("reset") || /type=recovery/.test(window.location.hash));

export const cloudConfigured = Boolean(url && publishableKey);
export const supabase = cloudConfigured
  ? createClient(url, publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

export async function signUpStudent(email, password, fullName) {
  if (!supabase) throw new Error("Supabase n’est pas configuré");
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName, role: "student" } } });
  if (error) throw error;
  return data;
}

export async function signIn(email, password) {
  if (!supabase) throw new Error("Supabase n’est pas configuré");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function requestPasswordReset(email){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:`${window.location.origin}/?reset=1`});
  if(error)throw error;
}

export async function updatePassword(password){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const {error}=await supabase.auth.updateUser({password});
  if(error)throw error;
}

export async function linkParentWithCode(familyCode){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const code=(familyCode||"").trim();
  if(!code)throw new Error("Code familial requis");
  const {data,error}=await supabase.rpc("link_parent_with_code",{link_code:code});
  if(error)throw error;
  return data;
}

export async function signUpParent(email,password,fullName,familyCode="",phone=""){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const code=(familyCode||"").trim();
  const {data,error}=await supabase.auth.signUp({email,password,options:{data:{full_name:fullName,role:"parent",phone}}});
  if(error)throw error;
  return {...data,requiresSignIn:!data.session,pendingFamilyCode:code};
}

export async function currentCloudAccount() {
  if (!supabase) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const { data: profile, error } = await supabase.from("profiles").select("*").eq("id", session.user.id).single();
  if (error) throw error;
  return { session, profile };
}

export async function signOutCloud() { if (supabase) await supabase.auth.signOut(); }

export async function loadCloudData() {
  if (!supabase) return null;
  const [studentsResult, absencesResult, delaysResult, monthlyResult,notificationsResult,reportCardsResult] = await Promise.all([
    supabase.from("students").select("*").order("created_at"),
    supabase.from("absence_requests").select("*").order("created_at", { ascending: false }),
    supabase.from("delays").select("*").order("occurred_on", { ascending: false }),
    supabase.from("monthly_observations").select("*").order("month", { ascending: false }),
    supabase.from("notifications").select("*").order("created_at",{ascending:false}),
    supabase.from("report_cards").select("*").order("created_at",{ascending:false})
  ]);
  const failed=[studentsResult,absencesResult,delaysResult,monthlyResult,notificationsResult,reportCardsResult].find(result=>result.error);if(failed)throw failed.error;
  await Promise.all(studentsResult.data.map(async student=>{
    if(!student.photo_path)return;
    const {data}=await supabase.storage.from("student-photos").createSignedUrl(student.photo_path,3600);
    student.photo_url=data?.signedUrl||null;
  }));
  const [events,contacts]=await Promise.all([loadEvents(),loadStaffContacts()]);
  return { students:studentsResult.data, absences:absencesResult.data, delays:delaysResult.data, monthly:monthlyResult.data,notifications:notificationsResult.data,reportCards:reportCardsResult.data,...events,contacts };
}

// E-mails et parents rattachés, réservés à l'équipe (la base ne renvoie rien aux autres comptes).
// Chargés à part : si la migration n'est pas encore passée, le reste de l'appli fonctionne.
async function loadStaffContacts(){
  try{
    const {data,error}=await supabase.rpc("student_contacts");
    if(error)throw error;
    return data||[];
  }catch(error){
    console.warn("Coordonnées indisponibles",error);
    return null;
  }
}

// L'élève enregistre ses propres coordonnées sur sa fiche.
export async function saveStudentContact({phone,address,postalCode,city}){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const {data:{session}}=await supabase.auth.getSession();
  if(!session)throw new Error("Session expirée : reconnectez-vous");
  const {data,error}=await supabase.from("students").update({phone,address,postal_code:postalCode,city}).eq("user_id",session.user.id).select("id");
  if(error)throw error;
  if(!data?.length)throw new Error("Fiche élève introuvable");
}

// Le parent enregistre son propre téléphone.
export async function saveParentPhone(phone){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  const {error}=await supabase.rpc("update_my_phone",{new_phone:phone});
  if(error)throw error;
}

export async function uploadStudentPhoto(userId,file){
  if(!supabase||!file)return null;
  const extension=(file.name.split(".").pop()||"jpg").replace(/[^a-zA-Z0-9]/g,"").toLowerCase();
  const path=`${userId}/profile.${extension}`;
  const {error:uploadError}=await supabase.storage.from("student-photos").upload(path,file,{contentType:file.type,upsert:true});
  if(uploadError)throw uploadError;
  const {error:updateError}=await supabase.from("students").update({photo_path:path}).eq("user_id",userId);
  if(updateError)throw updateError;
  return path;
}

export async function createAbsenceRequest({ studentId, date, reason, file, userId,targetCoach,requestType="absence" }) {
  if (!supabase) throw new Error("Supabase n’est pas configuré");
  const requestId=crypto.randomUUID();
  const documentPath=file?await uploadAbsenceDocument(userId,requestId,file):null;
  const { data,error }=await supabase.from("absence_requests").insert({id:requestId,student_id:studentId,absence_date:date,reason,target_coach:targetCoach,request_type:requestType,document_path:documentPath,document_name:file?.name||null,document_type:file?.type||null}).select().single();
  if(error)throw error;return data;
}

export async function markNotificationsRead(){
  if(!supabase)return;
  const {data:{session}}=await supabase.auth.getSession();
  if(!session)return;
  const {error}=await supabase.from("notifications").update({read_at:new Date().toISOString()}).eq("recipient_id",session.user.id).is("read_at",null);
  if(error)throw error;
}

export async function reviewAbsenceRequest(id, status, comment="", equestrianCourseStatus=null) {
  if (!supabase) throw new Error("Supabase n’est pas configuré");
  const account=await currentCloudAccount();
  const review=status==="pending"
    ? {status,reviewed_by:null,reviewed_at:null,review_comment:null,reviewed_by_name:null,equestrian_course_status:null}
    : {status,reviewed_by:account.profile.id,reviewed_at:new Date().toISOString(),review_comment:comment||null,reviewed_by_name:account.profile.full_name,equestrian_course_status:equestrianCourseStatus};
  const {error}=await supabase.from("absence_requests").update(review).eq("id",id);
  if(error)throw error;
}

export async function createTrackingItem(type, payload) {
  if (!supabase) throw new Error("Supabase n’est pas configuré");
  const account=await currentCloudAccount();
  const table=type==="absence"?"absence_requests":type==="delay"?"delays":"monthly_observations";
  const row=type==="absence"?{student_id:payload.studentId,absence_date:payload.date,reason:payload.text,status:"approved",reviewed_by:account.profile.id,reviewed_at:new Date().toISOString()}:type==="delay"?{student_id:payload.studentId,occurred_on:payload.date,details:payload.text,created_by:account.profile.id}:{student_id:payload.studentId,month:`${payload.date.slice(0,7)}-01`,occurred_on:payload.date,details:payload.text,created_by:account.profile.id};
  const {error}=await supabase.from(table).insert(row);if(error)throw error;
}

export async function uploadAbsenceDocument(userId, requestId, file) {
  if (!supabase || !file) return null;
  const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${userId}/${requestId}/${safeName}`;
  const { error } = await supabase.storage.from("absence-documents").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export async function signedDocumentUrl(path) {
  if (!supabase || !path) return null;
  const { data, error } = await supabase.storage.from("absence-documents").createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}

export async function uploadReportCard({studentId,title,schoolYear,period,file}){
  if(!supabase||!file)throw new Error("Le fichier du bulletin est obligatoire");
  const account=await currentCloudAccount(),id=crypto.randomUUID(),safeName=file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-");
  const path=`${studentId}/${id}/${safeName}`;
  const {error:uploadError}=await supabase.storage.from("report-cards").upload(path,file,{contentType:file.type,upsert:false});
  if(uploadError)throw uploadError;
  const {data,error}=await supabase.from("report_cards").insert({id,student_id:studentId,title,school_year:schoolYear,period,file_path:path,file_name:file.name,file_type:file.type||"application/pdf",uploaded_by:account.profile.id}).select().single();
  if(error)throw error;
  return data;
}

export async function signedReportCardUrl(path){
  if(!supabase||!path)return null;
  const {data,error}=await supabase.storage.from("report-cards").createSignedUrl(path,600);
  if(error)throw error;
  return data.signedUrl;
}

const vapidPublicKey=import.meta.env?.VITE_VAPID_PUBLIC_KEY||"BAFzlTas1NL3xcZ8lsK_zIu2WSNgVtl422abqfeeZET6n2cgJgs4Fxf0NuqFweAoMdfkqRpY_jLdUPRQvocin4c";

function base64UrlToBytes(value){
  const base64=(value+"=".repeat((4-value.length%4)%4)).replace(/-/g,"+").replace(/_/g,"/");
  return Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
}

async function savePushSubscription(userId,subscription){
  const {endpoint,keys}=subscription.toJSON();
  return supabase.from("push_subscriptions").upsert({user_id:userId,endpoint,p256dh:keys.p256dh,auth:keys.auth},{onConflict:"endpoint"});
}

// Abonne cet appareil aux notifications push du compte connecté.
export async function enablePushOnThisDevice(registration){
  if(!supabase||!registration?.pushManager)return false;
  const {data:{session}}=await supabase.auth.getSession();
  if(!session)return false;
  const subscribe=()=>registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:base64UrlToBytes(vapidPublicKey)});
  let subscription=await registration.pushManager.getSubscription()||await subscribe();
  let {error}=await savePushSubscription(session.user.id,subscription);
  if(error){
    // Abonnement resté attaché à un autre compte sur ce téléphone : on en crée un neuf.
    await subscription.unsubscribe();
    subscription=await subscribe();
    ({error}=await savePushSubscription(session.user.id,subscription));
    if(error)throw error;
  }
  return true;
}

// À appeler avant la déconnexion, tant que la session est encore valide.
export async function disablePushOnThisDevice(){
  if(!supabase||!("serviceWorker" in navigator))return;
  const registration=await navigator.serviceWorker.getRegistration();
  const subscription=await registration?.pushManager?.getSubscription();
  if(!subscription)return;
  await supabase.from("push_subscriptions").delete().eq("endpoint",subscription.endpoint);
  await subscription.unsubscribe();
}

// Concours. Chargés à part : si la migration n'est pas encore passée, le reste de l'appli fonctionne.
async function loadEvents(){
  try{
    const [eventsResult,entriesResult,documentsResult]=await Promise.all([
      supabase.from("events").select("*").order("event_date"),
      supabase.from("event_entries").select("*").order("sort_order").order("created_at"),
      supabase.from("event_documents").select("*").order("created_at")
    ]);
    const failed=[eventsResult,entriesResult,documentsResult].find(result=>result.error);if(failed)throw failed.error;
    const documents=documentsResult.data;
    if(documents.length){
      const {data}=await supabase.storage.from("event-documents").createSignedUrls(documents.map(d=>d.file_path),3600);
      documents.forEach((d,i)=>{d.url=data?.[i]?.signedUrl||null;});
    }
    return {events:eventsResult.data,eventEntries:entriesResult.data,eventDocuments:documents};
  }catch(error){
    console.warn("Concours indisponibles",error);
    return {events:[],eventEntries:[],eventDocuments:[]};
  }
}

export async function saveEvent({id,title,date,endDate,location,message}){
  if(!supabase)throw new Error("Supabase n’est pas configuré");
  if(endDate&&endDate<date)throw new Error("La date de fin doit suivre la date de début.");
  const row={title,event_date:date,...(endDate!==undefined?{end_date:endDate||null}:{}),location:location||null,message:message||null};
  if(id){const {error}=await supabase.from("events").update(row).eq("id",id);if(error)throw error;return id;}
  const account=await currentCloudAccount();
  const {data,error}=await supabase.from("events").insert({...row,created_by:account.profile.id}).select("id").single();
  if(error)throw error;return data.id;
}

export async function deleteEvent(id){
  const {data:documents}=await supabase.from("event_documents").select("file_path").eq("event_id",id);
  if(documents?.length)await supabase.storage.from("event-documents").remove(documents.map(d=>d.file_path));
  const {error}=await supabase.from("events").delete().eq("id",id);if(error)throw error;
}

export async function uploadEventDocument(eventId,file){
  const id=crypto.randomUUID(),safeName=file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-"),path=`${eventId}/${id}-${safeName}`;
  const {error:uploadError}=await supabase.storage.from("event-documents").upload(path,file,{contentType:file.type,upsert:false});
  if(uploadError)throw uploadError;
  const {error}=await supabase.from("event_documents").insert({id,event_id:eventId,file_path:path,file_name:file.name,file_type:file.type||"application/octet-stream"});
  if(error)throw error;
}

export async function deleteEventDocument(id,path){
  await supabase.storage.from("event-documents").remove([path]);
  const {error}=await supabase.from("event_documents").delete().eq("id",id);if(error)throw error;
}

function eventEntryRow({eventId,studentId,classLabel,classDate,classTime,bib,ridingTime,sortOrder=0}){
  return {event_id:eventId,student_id:studentId,class_label:classLabel,class_date:classDate||null,class_time:classTime||null,bib:bib||null,riding_time:ridingTime||null,sort_order:sortOrder};
}

export async function saveEventEntry({id,...entry}){
  const row=eventEntryRow(entry);
  const {error}=id?await supabase.from("event_entries").update(row).eq("id",id):await supabase.from("event_entries").insert(row);
  if(error)throw error;
}

// Programme collé : toutes les lignes partent en une seule écriture.
export async function saveEventEntries(entries){
  if(!entries.length)return;
  const {error}=await supabase.from("event_entries").insert(entries.map(eventEntryRow));if(error)throw error;
}

export async function replaceEventEntries(eventId){
  const {error}=await supabase.from("event_entries").delete().eq("event_id",eventId);if(error)throw error;
}

export async function deleteEventEntry(id){
  const {error}=await supabase.from("event_entries").delete().eq("id",id);if(error)throw error;
}

export async function updateWarning(id,{date,text}){
  const {error}=await supabase.from("monthly_observations").update({details:text,occurred_on:date,month:`${date.slice(0,7)}-01`}).eq("id",id);
  if(error)throw error;
}

export async function deleteWarning(id){
  const {error}=await supabase.from("monthly_observations").delete().eq("id",id);
  if(error)throw error;
}
