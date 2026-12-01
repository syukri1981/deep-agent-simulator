select count(*) from tool_execution_requests where status='awaiting_approval';

select request_id, tool_name, status, arguments_hash, principal_name_snapshot,
       approval_token_hash is not null as challenge
from tool_execution_requests;

select request_id,status, result_json, error_category, completed_at is not null as completed
from tool_execution_requests;

select request_id, from_status, to_status, actor_name_snapshot, summary
from tool_execution_events  order by id;"



select * from tool_execution_requests where status='awaiting_approval';

select * from auth_users;