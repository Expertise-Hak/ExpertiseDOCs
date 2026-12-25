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
