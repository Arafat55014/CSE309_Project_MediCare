insert into public.departments (id, name, description)
values
    ('demo-medicine', 'Medicine', 'Fictional academic demonstration department'),
    ('demo-cardiology', 'Cardiology', 'Fictional academic demonstration department'),
    ('demo-pediatrics', 'Pediatrics', 'Fictional academic demonstration department')
on conflict (id) do nothing;
