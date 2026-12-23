---
title: "Episode 28: Loading model - tinyobjloader"
description: "Load the Viking Room OBJ with tinyobjloader, turn its positions and UVs into Vulkan vertex and index buffers, and sample its texture."
pubDate: "2026-12-23 20:15:00 +0900"
category: "Vulkan"
tags: ["vulkan", "3d", "graphics", "vertex-buffer", "index-buffer", "textures", "c++", "rendering"]
heroImage: "/assets/img/vulkan-viking-room-30fps.gif"
heroAlt: "The textured Viking Room model rotates in the Vulkan sample window."
---

In [Episode 27](/posts/learning-vulkan-depth-buffering/), we used a depth buffer to keep the front square in front of the rear one. That gives us a way to handle overlapping surfaces. Now we can put it to work on a 3D model with many surfaces.

So far, we have typed the vertices of our squares into the program. Imagine doing that for a room full of furniture, beams and candles. Artists usually build models in tools such as [Blender](https://www.blender.org/), then export the geometry and its materials for a program to read.

Following the [Vulkan tutorial on loading models](https://docs.vulkan.org/tutorial/latest/08_Loading_models.html), we'll load the Viking Room with [tinyobjloader](https://github.com/tinyobjloader/tinyobjloader). The [sample source](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/24_loading_models) reads the model, prepares the data for our existing Vulkan pipeline and displays the room shown above.

## 1. Meet the model files

The sample uses three files from the same directory.

- `viking_room.obj` describes the geometry and refers to texture coordinates.
- `viking_room.mtl` names the material and refers to the image used for its color.
- `viking_room.png` contains the image we sample when shading the model.

The Viking Room model is by [nigelgoh on Sketchfab](https://sketchfab.com/3d-models/viking-room-a49f1b8e4f5c4ecf9e1fe7d81915ad38), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Vulkan tutorial provides a resized and reoriented OBJ and its texture. Our sample adds the companion MTL file for the material assigned to the faces.

An OBJ stores positions and texture coordinates in separate lists. A position has three numbers, while a texture coordinate, often called a **UV**, has two. A face refers to entries in those lists to say which corners form the face.

Here is a small example of the OBJ notation. These numbers illustrate the format.

~~~text
v  0.0 0.0 0.0
v  1.0 0.0 0.0
v  0.0 1.0 0.0
vt 0.0 0.0
vt 1.0 0.0
vt 0.0 1.0
f  1/1 2/2 3/3
~~~

The `v` lines give the three positions. The `vt` lines give the UVs. In the face, `1/1` means position 1 and texture coordinate 1. Positive OBJ indices start at 1. The three pairs describe one triangle. OBJ files can also include normal indices, which our current shader does not use.

The material file contains this entry.

~~~text
newmtl Texture1
Kd 1.0 1.0 1.0
map_Kd viking_room.png
~~~

`newmtl` names the material. `Kd` gives its diffuse color, and `map_Kd` names the diffuse image. Our sample uses one material and explicitly loads the PNG in `main.cpp`.

## 2. Add tinyobjloader to the build

The root `CMakeLists.txt` fetches tinyobjloader with CMake's FetchContent support.

~~~cmake
FetchContent_Declare(tinyobjloader
    GIT_REPOSITORY https://github.com/tinyobjloader/tinyobjloader.git
    GIT_TAG release
    GIT_SHALLOW TRUE
)

FetchContent_MakeAvailable(glfw tinyobjloader)
~~~

`FetchContent_Declare` records the dependency name and where CMake can fetch it. `GIT_TAG` selects the repository's `release` branch, and `GIT_SHALLOW TRUE` requests a shallow clone. `FetchContent_MakeAvailable` makes the declared dependencies available to the build.

The sample then links the tinyobjloader target.

~~~cmake
target_link_libraries(loading_models PRIVATE
    glfw Vulkan::Vulkan glm::glm tinyobjloader)
~~~

The first argument is our executable target. `PRIVATE` makes these dependencies part of building and linking that target. The remaining arguments name the libraries it uses. Because we link the compiled tinyobjloader target, the loader source can include its header directly.

~~~cpp
#include <tiny_obj_loader.h>
~~~

The sample's CMake file also copies the OBJ, MTL and PNG beside the executable. That lets us find the assets from the directory passed to the sample at startup.

## 3. Read the OBJ

Our `ModelLoader` returns two arrays that the Vulkan code can upload.

~~~cpp
struct ModelData
{
    std::vector<ModelVertex> vertices;
    std::vector<uint32_t> indices;
};

class ModelLoader
{
public:
    static ModelData load(const std::filesystem::path& path);
};
~~~

`load` takes the path to the OBJ. Its result holds the vertices and the indices that refer to them. Each `ModelVertex` contains a position, a color and a UV.

~~~cpp
struct ModelVertex
{
    glm::vec3 position;
    glm::vec3 color;
    glm::vec2 texCoord;
    // Vulkan binding and attribute descriptions follow.
};
~~~

In `src/modelLoader.cpp`, we first prepare containers for tinyobjloader's output and call `LoadObj`.

~~~cpp
tinyobj::attrib_t attributes;
std::vector<tinyobj::shape_t> shapes;
std::vector<tinyobj::material_t> materials;
std::string warning, error;

const auto materialDirectory = path.parent_path().string() + "/";

if (!tinyobj::LoadObj(&attributes, &shapes, &materials, &warning, &error,
                      path.string().c_str(), materialDirectory.c_str(), true))
    throw std::runtime_error("failed to load OBJ: " + path.string() + ": " + warning + error);
~~~

The arguments have the following roles.

1. `&attributes` receives the position and texture-coordinate arrays, along with other OBJ attributes if present.
2. `&shapes` receives the shapes and their face indices.
3. `&materials` receives the material definitions read from the MTL.
4. `&warning` and `&error` receive diagnostic messages. The function returns `false` if loading fails.
5. `path.string().c_str()` supplies the OBJ filename as a C string.
6. `materialDirectory.c_str()` tells the loader where to look for the MTL. We use the OBJ's parent directory so the lookup does not depend on the working directory.
7. `true` asks tinyobjloader to triangulate faces. Our pipeline draws triangles, so each group of three corners can form one triangle.

The loader logs any warning after a successful load. It also checks the material IDs on the faces. Our sample binds one texture for the whole mesh, so it reports an error if a face has no material or if the mesh uses more than one material.

## 4. Turn OBJ corners into Vulkan vertices

An OBJ face can use one position with different UVs on different faces. This happens at a **texture seam**, where two parts of a surface meet in 3D but sit in different places in the image.

Our Vulkan vertex buffer stores the position and UV together. We therefore identify each vertex by the pair of OBJ indices. The same position with a different UV needs a separate vertex in our buffer.

The sample uses this key and hash function.

~~~cpp
struct VertexKey
{
    int position;
    int texCoord;

    bool operator==(const VertexKey&) const = default;
};

struct VertexKeyHash
{
    std::size_t operator()(const VertexKey& key) const noexcept
    {
        const auto position = std::hash<int>{}(key.position);
        const auto texCoord = std::hash<int>{}(key.texCoord);
        return position ^ (texCoord + 0x9e3779b9U + (position << 6) + (position >> 2));
    }
};
~~~

The default equality operator compares both fields. The hash function combines hashes of the two integers so the pair can be used in an `unordered_map`. The map will store the index of the corresponding vertex in our output array.

We create the output arrays and the map, then walk through each shape's corners.

~~~cpp
ModelData model;
std::unordered_map<VertexKey, uint32_t, VertexKeyHash> uniqueVertices;
~~~

The map associates a position/UV key with a `uint32_t` index in `model.vertices`. `VertexKeyHash` tells the map how to hash the key. The following excerpt shows the conversion inside the corner loop.

~~~cpp
const VertexKey key{corner.vertex_index, corner.texcoord_index};
if (key.position < 0 || key.texCoord < 0 ||
    static_cast<std::size_t>(key.position) >= attributes.vertices.size() / 3 ||
    static_cast<std::size_t>(key.texCoord) >= attributes.texcoords.size() / 2)
    throw std::runtime_error("OBJ contains a missing or invalid position or UV");

auto [entry, inserted] = uniqueVertices.try_emplace(key, 0);

if (inserted)
{
    if (model.vertices.size() >= std::numeric_limits<uint32_t>::max())
        throw std::runtime_error("OBJ has too many vertices");

    const auto p = static_cast<std::size_t>(key.position) * 3;
    const auto t = static_cast<std::size_t>(key.texCoord) * 2;

    entry->second = static_cast<uint32_t>(model.vertices.size());

    model.vertices.push_back(ModelVertex{
        .position = {attributes.vertices[p], attributes.vertices[p + 1], attributes.vertices[p + 2]},
        .color = {1.0F, 1.0F, 1.0F},
        .texCoord = {attributes.texcoords[t], 1.0F - attributes.texcoords[t + 1]}});
}

model.indices.push_back(entry->second);
~~~

First, tinyobjloader gives us zero-based indices in `corner.vertex_index` and `corner.texcoord_index`. We check that both are present and within their arrays. Each position takes three floats, and each UV takes two, which explains the divisions in the bounds checks.

`try_emplace(key, 0)` looks up the pair and inserts it with an initial value of zero if it is new. It returns an iterator and a Boolean. When `inserted` is true, we assign the next vertex index and append a `ModelVertex`. When the pair already exists, `entry->second` holds its earlier index.

![The position and UV key (0, 0) is found in the hash map and returns vertex index 0.](/assets/img/vulkan-obj-shared-vertices.svg)

The diagram shows the map after three vertices have been added. When another face uses the same position and UV pair `(0, 0)`, the lookup returns index 0, so we can reuse that vertex. We still append an index for every corner. If the position had a different UV, the loader would create another vertex.

The multiplications by 3 and 2 turn the OBJ entry numbers into offsets in the flat float arrays. We set the color to white because the texture supplies the visible color. We also flip V with `1.0F - v` to match the image orientation used by this sample.

Finally, `push_back(entry->second)` records the vertex index for every corner. This gives us one index per triangle corner while allowing repeated corners to share a vertex. The full loader also checks that the final index count is valid for our draw call.

## 5. Upload the geometry

In `main.cpp`, we load the model once and create the two GPU buffers.

~~~cpp
const auto model = ModelLoader::load(directory / "viking_room.obj");

_vertexBuffer = std::make_unique<VertexBuffer>(
    *_device, model.vertices.data(), model.vertices.size() * sizeof(ModelVertex));
_indexBuffer = std::make_unique<IndexBuffer>(
    *_device, model.indices.data(), model.indices.size());
~~~

`ModelLoader::load` receives the path formed by joining the asset directory and OBJ filename. `std::make_unique` constructs each buffer and gives the program ownership of it.

For `VertexBuffer`, we pass the device, a pointer to the first vertex and the size in bytes. The byte count is the number of vertices multiplied by `sizeof(ModelVertex)`. For `IndexBuffer`, we pass the device, a pointer to the first `uint32_t` index and the number of indices. Its constructor calculates the byte count.

Both buffers use a temporary staging buffer to copy the data into device-local memory. To read those bytes, Vulkan also needs to know where each field sits within a vertex. The sample supplies these descriptions from `ModelVertex`.

~~~cpp
static vk::VertexInputBindingDescription bindingDescription()
{
    return {.binding = 0, .stride = sizeof(ModelVertex),
            .inputRate = vk::VertexInputRate::eVertex};
}

static std::array<vk::VertexInputAttributeDescription, 3> attributeDescriptions()
{
    return {{
        {.location = 0, .binding = 0, .format = vk::Format::eR32G32B32Sfloat, .offset = offsetof(ModelVertex, position)},
        {.location = 1, .binding = 0, .format = vk::Format::eR32G32B32Sfloat, .offset = offsetof(ModelVertex, color)},
        {.location = 2, .binding = 0, .format = vk::Format::eR32G32Sfloat, .offset = offsetof(ModelVertex, texCoord)}}};
}
~~~

Binding 0 is the buffer slot used for these vertices. The stride is the size of one `ModelVertex` in bytes, and `eVertex` advances to the next vertex for each vertex index.

Each attribute description connects a shader location to a field in binding 0. The position and color each contain three 32-bit floats, and the UV contains two. `offsetof` supplies the byte offset of the named field within `ModelVertex`.

## 6. Load and sample the texture

The same setup code creates the texture image separately.

~~~cpp
_texture = std::make_unique<TextureImage>(*_device, directory / "viking_room.png");
~~~

The constructor receives the device and PNG path. In `src/textureImage.cpp`, it starts by decoding the file with stb_image.

~~~cpp
int width = 0, height = 0, sourceChannels = 0;
const std::string filename = path.string();
std::unique_ptr<stbi_uc, decltype(&stbi_image_free)> pixels(
    stbi_load(filename.c_str(), &width, &height, &sourceChannels, 0), &stbi_image_free);
~~~

The first `stbi_load` argument is the filename. The next three are pointers where stb_image writes the width, height and original channel count. The final `0` asks it to keep the original number of channels. The returned pointer holds the decoded pixels, or is null on failure. The unique pointer calls `stbi_image_free` when the pixels are released.

The constructor checks the result and the dimensions. It keeps RGB or RGBA when the device supports the required image format, and converts other cases to RGBA. It then copies the pixels through a staging buffer into a Vulkan image, transitions the image for shader reading, and creates an image view and sampler.

Each frame's descriptor set refers to the same uploaded texture.

~~~cpp
_descriptorSets->writeTexture(frame, *_texture);
~~~

`frame` selects the descriptor set for that frame slot. `*_texture` supplies the texture object whose image view and sampler the descriptor will use.

The vertex shader passes each UV onward. Vulkan interpolates those coordinates across the triangle, and our fragment shader samples the image at the interpolated position.

~~~hlsl
[[vk::binding(1, 0)]]
Sampler2D colorTexture;

[shader("fragment")]
float4 fragMain(VertexOutput inVert) : SV_Target
{
    return colorTexture.Sample(inVert.texCoord);
}
~~~

The binding attribute places the texture at binding 1 in descriptor set 0. `Sample` takes the interpolated UV and returns the color from the texture. That color becomes the fragment's output.

## 7. Draw the room

When recording the draw command, we bind the vertex and index buffers and issue an indexed draw. The relevant calls in `src/commandBuffer.cpp` are shown here.

~~~cpp
commandBuffer.bindVertexBuffers(0, *vertexBuffer.handle(), vk::DeviceSize{0});
commandBuffer.bindIndexBuffer(*indexBuffer.handle(), 0, vk::IndexType::eUint32);

// The pipeline, descriptors, viewport and scissor are bound before the draw.
commandBuffer.drawIndexed(indexBuffer.indexCount(), 1, 0, 0, 0);
~~~

For `bindVertexBuffers`, the first `0` selects vertex binding 0, the handle identifies the buffer, and the final `0` is the byte offset. For `bindIndexBuffer`, we pass the index buffer handle, a zero byte offset and the type of each index. The type matches our `uint32_t` array.

The five arguments to `drawIndexed` are the index count, instance count, first index, vertex offset and first instance. We draw all the indices once, starting at index zero, with no vertex or instance offset.

## 8. Final result

The captured sample below shows the room rotating. The loader reports **4,675 vertices and 11,484 indices**, which make **3,828 triangles**. The model and view matrices move the room relative to the camera, and the depth buffer keeps the nearer opaque surfaces visible as the room turns.

We now have a path from an artist's OBJ file to a textured Vulkan draw. The same loader can handle other single-material OBJ files with positions and UVs that tinyobjloader can triangulate. Supporting several materials would also require choosing the appropriate texture for each group of faces.

![The textured Viking Room rotates in the Vulkan sample, showing the model from different angles.](/assets/img/vulkan-viking-room-30fps.gif)
