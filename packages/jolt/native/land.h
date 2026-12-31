// The land that bodies stand on, as one shape made of tiles. A body for each tile would let what slides hop at every border.
// Each tile is a height field that also has the corners around it, so that Jolt knows which edges are none. What hits a
// triangle of those is left out, because the tile next to it has the same triangle.
//
// The field of a tile is made when something first comes near it. A step or a question that needs one that is not there
// writes it down in `wanted`, and has to be done again once it is made. So the result never depends on which tiles there were.
#pragma once

struct Land final : Shape {
	/// Cells along a tile, corners along its field (one before and two after), and what Jolt makes of that number.
	static constexpr int cCells = 32, cCorners = 35, cStride = 36;
	/// The number of a tile follows from its place, so a contact that Jolt keeps stays right when other land comes and goes.
	/// Tiles repeat after 512, and no land is as large as that.
	static constexpr int cAround = 512;
	static constexpr uint cTileBits = 18, cTriangleBits = 13;

	struct Tile { RefConst<HeightFieldShape> field; float low = FLT_MAX, high = -FLT_MAX; };
	/// 32 by 32 tiles, which versions of a land share as long as they are the same.
	struct Sheet : RefTarget<Sheet> { Tile tiles[1024]; };
	/// A part of the land that is a body for whoever asks. Its first corner and its size are in cells.
	struct Piece {
		uint32 id;
		int32 x, z, wide, deep;
		float friction, restitution;
		uint32 groups;
	};

	/// The side of a cell, and where corner 0, 0 is.
	float cell, x, z;
	/// The first tile along x and along z.
	int32 firstX, firstZ;
	Ref<Sheet> sheets[256];
	std::vector<Piece> pieces;
	static inline std::set<uint32> wanted;
	/// The groups of the body that collides with the land in a step, or nothing for a question, which has a filter of its own.
	static inline const uint32 *against = nullptr;

	Land(float cell, float x, float z, int32 firstX, int32 firstZ)
		: Shape(EShapeType::User1, EShapeSubType::User1), cell(cell), x(x), z(z), firstX(firstX), firstZ(firstZ) {}

	static uint32 number(int32 i, int32 j) { return uint32(j & (cAround - 1)) << 9 | uint32(i & (cAround - 1)); }
	static uint32 sheetOf(uint32 n) { return (n >> 14) << 4 | (n & 511) >> 5; }
	static uint32 placeOf(uint32 n) { return (n >> 9 & 31) << 5 | (n & 31); }
	const Tile *tile(uint32 n) const {
		const Sheet *sheet = sheets[sheetOf(n)];
		const Tile *found = sheet ? &sheet->tiles[placeOf(n)] : nullptr;
		return found && found->low <= found->high ? found : nullptr;
	}
	/// Where the one tile with this number is that this land can have.
	int32 along(uint32 n) const { return firstX + ((int32(n & 511) - firstX) & (cAround - 1)); }
	int32 across(uint32 n) const { return firstZ + ((int32(n >> 9) - firstZ) & (cAround - 1)); }
	/// The first corner of the field of a tile.
	Vec3 corner(uint32 n) const { return Vec3(x + float(along(n) * cCells - 1) * cell, 0, z + float(across(n) * cCells - 1) * cell); }

	struct Part { uint32 tile; int column, row; };
	/// Which tile a triangle is of, and which cell of its field.
	static Part partOf(const SubShapeID &id) {
		SubShapeID rest, none;
		uint32 tile = id.PopID(cTileBits, rest), at = rest.PopID(cTriangleBits, none) >> 1;
		return { tile, int(at % cStride), int(at / cStride) };
	}
	static bool inner(const Part &part) { return part.column >= 1 && part.row >= 1 && part.column <= cCells && part.row <= cCells; }
	const Piece *pieceOf(const SubShapeID &id) const {
		Part part = partOf(id);
		int32 i = along(part.tile) * cCells + part.column - 1, j = across(part.tile) * cCells + part.row - 1;
		for (const Piece &p : pieces) if (i >= p.x && j >= p.z && i < p.x + p.wide && j < p.z + p.deep) return &p;
		return nullptr;
	}

	/// Every tile that a box can meet on its way, in the order of their places. Those without a field are wanted, also when
	/// something was found already, so what is wanted depends on where things are and on nothing else.
	template <class Use> void each(const AABox &box, Vec3Arg way, Use &&use) const {
		AABox all = box, end = box;
		end.Translate(way);
		all.Encapsulate(end);
		all.ExpandBy(Vec3::sReplicate(1e-3f * cell));
		const float side = cCells * cell;
		const Vec3 middle = box.GetCenter(), half = 0.5f * box.GetSize() + Vec3::sReplicate(1e-3f * cell);
		const RayInvDirection direction(way);
		const bool moves = way != Vec3::sZero();
		// A box can be larger than any number of tiles.
		auto within = [&](float at, float origin, int32 first) { return first + int32(floor(Clamp((at - origin) / side - float(first), -1.0f, float(cAround)))); };
		int32 left = max(firstX, within(all.mMin.GetX(), x, firstX)), right = min(firstX + cAround - 1, within(all.mMax.GetX(), x, firstX));
		int32 near = max(firstZ, within(all.mMin.GetZ(), z, firstZ)), far = min(firstZ + cAround - 1, within(all.mMax.GetZ(), z, firstZ));
		for (int32 j = near; j <= far; j++) for (int32 i = left; i <= right; i++) {
			uint32 n = number(i, j);
			const Tile *t = tile(n);
			if (!t || all.mMin.GetY() > t->high || all.mMax.GetY() < t->low) continue;
			if (moves) {
				Vec3 low(x + i * side, t->low, z + j * side), high(x + (i + 1) * side, t->high, z + (j + 1) * side);
				if (RayAABox(middle, direction, low - half, high + half) > 1) continue;
			}
			if (t->field) use(n, *t->field);
			else wanted.insert(n);
		}
	}

	/// Hands on what hits the tile itself, and not the corners around it. Nor what hits no piece, or one that the body does not
	/// meet: Jolt would take the edge of the ground beside it for one between two triangles, and let the body sink in there.
	template <class C> struct Inner final : C {
		const Land &land;
		C &next;
		uint before;
		Inner(const Land &land, C &next, uint before) : C(next), land(land), next(next), before(before) {}
		void AddHit(const typename C::ResultType &r) override {
			SubShapeID own = r.mSubShapeID2;
			if (before) r.mSubShapeID2.PopID(before, own);
			if (!inner(partOf(own))) return;
			const Piece *piece = land.pieceOf(own);
			if (!piece || (against && !meet(piece->groups, *against))) return;
			next.AddHit(r);
			this->UpdateEarlyOutFraction(next.GetEarlyOutFraction());
		}
	};
	static void collide(const Shape *a, const Shape *b, Vec3Arg scaleA, Vec3Arg scaleB, Mat44Arg ta, Mat44Arg tb, const SubShapeIDCreator &ia, const SubShapeIDCreator &ib, const CollideShapeSettings &settings, CollideShapeCollector &out, const ShapeFilter &filter) {
		const Land &land = *static_cast<const Land *>(b);
		AABox box = a->GetWorldSpaceBounds(tb.InversedRotationTranslation() * ta, scaleA);
		box.ExpandBy(Vec3::sReplicate(settings.mMaxSeparationDistance));
		Inner<CollideShapeCollector> inner(land, out, ib.GetNumBitsWritten());
		land.each(box, Vec3::sZero(), [&](uint32 n, const HeightFieldShape &field) {
			if (!out.ShouldEarlyOut()) CollisionDispatch::sCollideShapeVsShape(a, &field, scaleA, scaleB, ta, tb.PreTranslated(land.corner(n)), ia, ib.PushID(n, cTileBits), settings, inner, filter);
		});
	}
	static void cast(const ShapeCast &c, const ShapeCastSettings &settings, const Shape *b, Vec3Arg scale, const ShapeFilter &filter, Mat44Arg tb, const SubShapeIDCreator &ia, const SubShapeIDCreator &ib, CastShapeCollector &out) {
		const Land &land = *static_cast<const Land *>(b);
		Inner<CastShapeCollector> inner(land, out, ib.GetNumBitsWritten());
		land.each(c.mShapeWorldBounds, c.mDirection, [&](uint32 n, const HeightFieldShape &field) {
			Vec3 at = land.corner(n);
			if (!out.ShouldEarlyOut()) CollisionDispatch::sCastShapeVsShapeLocalSpace(c.PostTranslated(-at), settings, &field, scale, filter, tb.PreTranslated(at), ia, ib.PushID(n, cTileBits), inner);
		});
	}
	static void enlist() {
		for (EShapeSubType s : sConvexSubShapeTypes) {
			CollisionDispatch::sRegisterCollideShape(s, EShapeSubType::User1, collide);
			CollisionDispatch::sRegisterCastShape(s, EShapeSubType::User1, cast);
			CollisionDispatch::sRegisterCollideShape(EShapeSubType::User1, s, CollisionDispatch::sReversedCollideShape);
			CollisionDispatch::sRegisterCastShape(EShapeSubType::User1, s, CollisionDispatch::sReversedCastShape);
		}
	}

	bool CastRay(const RayCast &ray, const SubShapeIDCreator &id, RayCastResult &hit) const override {
		bool any = false;
		each(AABox(ray.mOrigin, ray.mOrigin), ray.mDirection, [&](uint32 n, const HeightFieldShape &field) {
			any |= field.CastRay(ray.Translated(-corner(n)), id.PushID(n, cTileBits), hit);
		});
		return any;
	}
	void CastRay(const RayCast &ray, const RayCastSettings &settings, const SubShapeIDCreator &id, CastRayCollector &out, const ShapeFilter &filter) const override {
		each(AABox(ray.mOrigin, ray.mOrigin), ray.mDirection, [&](uint32 n, const HeightFieldShape &field) {
			field.CastRay(ray.Translated(-corner(n)), settings, id.PushID(n, cTileBits), out, filter);
		});
	}

	/// The field that a triangle is of, where that is, and what is left of the name of the triangle.
	const Shape *fieldOf(const SubShapeID &id, SubShapeID &rest, Vec3 &at) const {
		uint32 n = id.PopID(cTileBits, rest);
		const Tile *t = tile(n);
		at = corner(n);
		return t ? t->field.GetPtr() : nullptr;
	}
	const Shape *GetLeafShape(const SubShapeID &id, SubShapeID &rest) const override { Vec3 at; return fieldOf(id, rest, at); }
	Vec3 GetSurfaceNormal(const SubShapeID &id, Vec3Arg p) const override {
		SubShapeID rest; Vec3 at;
		const Shape *field = fieldOf(id, rest, at);
		return field ? field->GetSurfaceNormal(rest, p - at) : Vec3::sAxisY();
	}
	void GetSupportingFace(const SubShapeID &id, Vec3Arg way, Vec3Arg scale, Mat44Arg t, SupportingFace &out) const override {
		SubShapeID rest; Vec3 at;
		if (const Shape *field = fieldOf(id, rest, at)) field->GetSupportingFace(rest, way, scale, t.PreTranslated(at), out);
	}
	TransformedShape GetSubShapeTransformedShape(const SubShapeID &id, Vec3Arg p, QuatArg q, Vec3Arg, SubShapeID &rest) const override {
		Vec3 at;
		const Shape *field = fieldOf(id, rest, at);
		return TransformedShape(RVec3(p + q * at), q, field, BodyID());
	}

	uint GetSubShapeIDBitsRecursive() const override { return cTileBits + cTriangleBits; }
	bool MustBeStatic() const override { return true; }
	/// It is always the same, so a land takes the place of another one without a word to the tree of the bodies.
	AABox GetLocalBounds() const override { return AABox(Vec3::sReplicate(-1e9f), Vec3::sReplicate(1e9f)); }
	const PhysicsMaterial *GetMaterial(const SubShapeID &) const override { return PhysicsMaterial::sDefault; }
	// A surface has no inside, and nothing asks for its triangles: an outline of all land would hide everything else.
	float GetInnerRadius() const override { return 0; }
	float GetVolume() const override { return 0; }
	MassProperties GetMassProperties() const override { return {}; }
	Stats GetStats() const override { return Stats(sizeof(*this), 0); }
	void CollidePoint(Vec3Arg, const SubShapeIDCreator &, CollidePointCollector &, const ShapeFilter &) const override {}
	void GetSubmergedVolume(Mat44Arg, Vec3Arg, const Plane &, float &a, float &b, Vec3 &c) const override { a = b = 0; c = Vec3::sZero(); }
	void CollideSoftBodyVertices(Mat44Arg, Vec3Arg, const CollideSoftBodyVertexIterator &, uint, int) const override {}
	void GetTrianglesStart(GetTrianglesContext &, const AABox &, Vec3Arg, QuatArg, Vec3Arg) const override {}
	int GetTrianglesNext(GetTrianglesContext &, int, Float3 *, const PhysicsMaterial **) const override { return 0; }
};

static Land *landOf(uint32 id) { return const_cast<Land *>(static_cast<const Land *>(shapes[id].GetPtr())); }
/// A land with the tiles of `from`, or with none. The pieces are in the input.
API uint32 land(uint32 from, float cell, float x, float z, int32 firstX, int32 firstZ, int pieces) {
	Reader r;
	Land *made = new Land(cell, x, z, firstX, firstZ);
	if (from) std::copy(std::begin(landOf(from)->sheets), std::end(landOf(from)->sheets), std::begin(made->sheets));
	for (int i = 0; i < pieces; i++) {
		Land::Piece p;
		p.id = r.u(); p.x = int32(r.u()); p.z = int32(r.u()); p.wide = int32(r.u()); p.deep = int32(r.u());
		p.friction = r.f(); p.restitution = r.f(); p.groups = r.u();
		made->pieces.push_back(p);
	}
	return keep(made);
}
/// These tiles are other ones: column, row, and their lowest and highest point. One whose lowest is above its highest is none.
API void landTiles(uint32 id, int count) {
	Reader r;
	Land *land = landOf(id);
	for (int i = 0; i < count; i++) {
		int32 column = int32(r.u()), row = int32(r.u());
		uint32 n = Land::number(column, row);
		Ref<Land::Sheet> &sheet = land->sheets[Land::sheetOf(n)];
		if (!sheet) sheet = new Land::Sheet;
		else if (sheet->GetRefCount() > 1) {
			Land::Sheet *own = new Land::Sheet;
			std::copy(std::begin(sheet->tiles), std::end(sheet->tiles), std::begin(own->tiles));
			sheet = own;
		}
		Land::Tile &tile = sheet->tiles[Land::placeOf(n)];
		tile.field = nullptr;
		tile.low = r.f();
		tile.high = r.f();
	}
}
/// Writes the column and the row of each tile that was wanted and not there, and says how many there are.
API int landWanted(uint32 id) {
	if (Land::wanted.empty()) return 0;
	const Land *land = landOf(id);
	output.clear();
	for (uint32 n : Land::wanted) { put(uint32(land->along(n))); put(uint32(land->across(n))); }
	Land::wanted.clear();
	return int(output.size() / 2);
}
/// Make the field of a tile, for every land that shares it. The 35 by 35 heights are in the input, and a hole is one that is
/// not finite. 0 when Jolt cannot make it.
API int landField(uint32 id, int32 column, int32 row) {
	Reader r;
	Land *land = landOf(id);
	HeightFieldShapeSettings s;
	s.mSampleCount = Land::cCorners;
	s.mScale = Vec3(land->cell, 1, land->cell);
	// Jolt keeps a height to one part in 65535 of what there is in its block, so a cliff makes nothing around it rough.
	s.mBitsPerSample = 16;
	s.mBlockSize = 2;
	s.mHeightSamples.resize(Land::cCorners * Land::cCorners);
	for (float &h : s.mHeightSamples) { h = r.f(); if (!isfinite(h)) h = HeightFieldShapeConstants::cNoCollisionValue; }
	ShapeRefC field = made(s);
	if (!field) return 0;
	uint32 n = Land::number(column, row);
	land->sheets[Land::sheetOf(n)]->tiles[Land::placeOf(n)].field = static_cast<const HeightFieldShape *>(field.GetPtr());
	return 1;
}
