def test_create_direction(client, account):
    _, _, _, admin = account('admin')
    _, _, _, author = account()
    assert client.get('/admin/fields', headers=author).status_code == 403
    assert client.post('/admin/fields', json={'name': 'Новое'}, headers=author).status_code == 403
    assert client.post('/admin/fields', json={'name': '  '}, headers=admin).status_code == 422
    response = client.post('/admin/fields', json={'name': '  Тестовое   направление '}, headers=admin)
    assert response.status_code == 201
    row = response.json()
    assert row['name'] == 'Тестовое направление' and row['is_active']
    assert client.post('/admin/fields', json={'name': 'тестовое направление'}, headers=admin).status_code == 409
    assert row in client.get('/admin/fields', headers=admin).json()
    assert any(f['id'] == row['id'] for f in client.get('/fields', headers=author).json())


def test_disable_and_restore_direction(client, account, db):
    from app.tables import Field, Form, FormStatus

    _, _, _, admin = account('admin')
    author_id, _, _, author = account()
    field = client.post('/admin/fields', json={'name': 'Направление для отключения'}, headers=admin).json()
    path = '/admin/fields/' + str(field['id'])
    form = Form(author_id=author_id, title='Историческая заявка', field_id=field['id'], status=FormStatus.DRAFT)
    db.add(form)
    db.commit()
    form_id = form.id
    assert client.patch(path, json={'is_active': False}, headers=author).status_code == 403
    assert client.patch(path, json={'is_active': 'false'}, headers=admin).status_code == 422
    assert client.patch('/admin/fields/2147483647', json={'is_active': False}, headers=admin).status_code == 404
    for _ in range(2):
        response = client.patch(path, json={'is_active': False}, headers=admin)
        assert response.status_code == 200
        assert response.json() == {**field, 'is_active': False}
    assert not any(f['id'] == field['id'] for f in client.get('/fields', headers=author).json())
    assert {**field, 'is_active': False} in client.get('/admin/fields', headers=admin).json()
    db.expire_all()
    assert db.get(Form, form_id).field_id == field['id']
    assert db.get(Field, field['id']).name == field['name']
    assert client.patch(path, json={'is_active': True}, headers=admin).json() == field
    assert any(f['id'] == field['id'] for f in client.get('/fields', headers=author).json())
